import { describe, expect, it } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'

const role = (key: string) => ({ permissions: getRoleProfilePermissions(key), isPlatformAdmin: false })
const customer = '/admin/customers/0b6c4f0e-9a1c-4a8e-9b1f-2f6f0d1c3a4b'

describe('canOpenAdminHref', () => {
  it('never links a company role to a platform-only page', () => {
    for (const key of ['company_admin', 'operations_manager', 'customer_service_agent']) {
      expect(canOpenAdminHref(role(key), '/admin/ediel/route-readiness')).toBe(false)
      expect(canOpenAdminHref(role(key), '/admin/ediel/messages/abc')).toBe(false)
      expect(canOpenAdminHref(role(key), '/admin/companies')).toBe(false)
      expect(canOpenAdminHref(role(key), '/admin/users?x=1')).toBe(false)
    }
  })

  it('lets the platform open everything', () => {
    expect(canOpenAdminHref({ permissions: [], isPlatformAdmin: true }, '/admin/ediel/route-readiness')).toBe(true)
  })

  it('follows the guard of the target page', () => {
    expect(canOpenAdminHref(role('operations_agent'), '/admin/operations/switches?stage=blocked')).toBe(true)
    expect(canOpenAdminHref(role('sales_manager'), '/admin/operations/switches')).toBe(false)
    expect(canOpenAdminHref(role('operations_agent'), '/admin/billing')).toBe(true)
    expect(canOpenAdminHref(role('pricing_approver'), '/admin/billing')).toBe(false)
    expect(canOpenAdminHref(role('executive_readonly'), '/admin/contracts')).toBe(role('executive_readonly').permissions.includes('contracts.read'))
    expect(canOpenAdminHref(role('partner_api_user'), customer)).toBe(false)
    expect(canOpenAdminHref(role('customer_service_agent'), `${customer}?tab=sites`)).toBe(true)
  })

  it('maps only the exact operations overview, not its sub-pages', () => {
    const permissions = { permissions: ['reports.read'], isPlatformAdmin: false }
    expect(canOpenAdminHref(permissions, '/admin/operations')).toBe(false)
    // Unknown sub-pages are left to the page itself.
    expect(canOpenAdminHref(permissions, '/admin/operations/lagkrav')).toBe(true)
  })

  it('does not treat a prefix of another word as the same page', () => {
    expect(canOpenAdminHref({ permissions: [], isPlatformAdmin: false }, '/admin/billingx')).toBe(true)
    expect(canOpenAdminHref({ permissions: [], isPlatformAdmin: false }, '/admin/billing/underlays')).toBe(false)
  })
})
