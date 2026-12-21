// QB8-2 (owner decision 2026-12-19): staff see on the customer card the credit that will be deducted from the
// next invoice. The card's behaviour is proven in qb8-customer-pending-credit-card.test.ts; this checks that the
// customer page mounts it in the billing tab with the customer's own company (not the selected company) and the
// same billing read right as the billing card. A full page render needs the whole customer-card IO graph.
import fs from 'node:fs'
import { expect, it } from 'vitest'

it('mounts the pending credit card in the billing tab with the customer company and billing read right', () => {
  const source = fs.readFileSync('app/admin/customers/[id]/page.part-4.tsx', 'utf8')
  expect(source).toContain('import CustomerPendingCreditCard from "@/components/admin/customers/CustomerPendingCreditCard"')
  const billingTab = source.slice(source.indexOf('{activeTab === "billing-metering" ? ('), source.indexOf('{isPlatformAdmin && activeTab === "analytics" ? ('))
  expect(billingTab).toContain('<CustomerBillingMeteringCard')
  expect(billingTab).toContain('<CustomerPendingCreditCard companyId={customerCompanyId} customerId={id} canReadBilling={canReadBilling} />')
  expect(billingTab.indexOf('<CustomerBillingMeteringCard')).toBeLessThan(billingTab.indexOf('<CustomerPendingCreditCard'))
})
