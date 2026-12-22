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
    // A sub-page is judged by its own guard; an unknown sub-page is not linked.
    expect(canOpenAdminHref(permissions, '/admin/operations/lagkrav')).toBe(false)
    expect(canOpenAdminHref(permissions, '/admin/operations/unknown-page')).toBe(false)
  })

  it('does not treat a prefix of another word as the same page', () => {
    expect(canOpenAdminHref({ permissions: ['billing_underlay.read'], isPlatformAdmin: false }, '/admin/billingx')).toBe(false)
    expect(canOpenAdminHref({ permissions: [], isPlatformAdmin: false }, '/admin/billing/underlays')).toBe(false)
  })

  it('ignores the query string and the fragment', () => {
    const agent = role('partner_api_user')
    expect(canOpenAdminHref(agent, '/admin/outbound')).toBe(true)
    expect(canOpenAdminHref(agent, '/admin/outbound/unresolved')).toBe(false)
    expect(canOpenAdminHref(agent, '/admin/outbound/unresolved#x')).toBe(false)
    expect(canOpenAdminHref(agent, '/admin/outbound/unresolved?a=1#x')).toBe(false)
    expect(canOpenAdminHref(role('pricing_approver'), '/admin/billing#x')).toBe(false)
  })

  it('maps dynamic detail paths to the guard of their page', () => {
    const operations = role('operations_agent')
    const sales = role('sales_manager')
    expect(canOpenAdminHref(operations, '/admin/operations/switches/abc')).toBe(true)
    expect(canOpenAdminHref(sales, '/admin/operations/switches/abc')).toBe(false)
    expect(canOpenAdminHref(operations, '/admin/operations/grid-owner-requests/')).toBe(true)
    expect(canOpenAdminHref(operations, '/admin/operations/grid-owner-requests/abc#history')).toBe(true)
    expect(canOpenAdminHref(role('partner_api_user'), '/admin/operations/grid-owner-requests/abc')).toBe(false)
    // A static sub-page is not a customer card.
    expect(canOpenAdminHref(role('sales_manager'), '/admin/customers/intake')).toBe(true)
    // Registering needs customers.write (H38) or customer_contracts.register (owner decision 2026-12-22); reading master data is not enough.
    expect(canOpenAdminHref(role('customer_service_agent'), '/admin/customers/intake')).toBe(true)
    expect(canOpenAdminHref(role('partner_manager'), '/admin/customers/intake')).toBe(false)
    expect(canOpenAdminHref(role('customer_service_agent'), '/admin/customers/tenant-test')).toBe(false)
  })

  it('denies unknown admin paths to company roles but not to the platform', () => {
    expect(canOpenAdminHref(role('company_admin'), '/admin/not-a-page')).toBe(false)
    expect(canOpenAdminHref({ permissions: [], isPlatformAdmin: true }, '/admin/not-a-page')).toBe(true)
  })

  it('denies anything but a root-relative path to company roles', () => {
    const admin = role('company_admin')
    for (const href of ['https://x/admin/platform/security', 'admin/platform/security', '//evil/admin', '//evil/retention/x', '/\\evil/admin', 'javascript:alert(1)', '', '?x=1', '#top']) {
      expect(canOpenAdminHref(admin, href), href).toBe(false)
    }
    // Root-relative paths outside /admin keep being left to their own area.
    expect(canOpenAdminHref(admin, '/retention/customer-records')).toBe(true)
    expect(canOpenAdminHref(admin, '/portal')).toBe(true)
  })

  it('accepts a trailing slash after a detail path', () => {
    expect(canOpenAdminHref(role('customer_service_agent'), `${customer}/`)).toBe(true)
    expect(canOpenAdminHref(role('operations_agent'), '/admin/operations/switches/abc/')).toBe(true)
    expect(canOpenAdminHref(role('sales_manager'), '/admin/operations/switches/abc/')).toBe(false)
  })
})
