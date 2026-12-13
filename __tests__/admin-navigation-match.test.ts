import { describe, expect, it } from 'vitest'
import { canAccessAdminNavigationItem, getAdminNavigationGroups } from '@/lib/admin/navigation'
import { findActiveAdminNavigationHref } from '@/lib/admin/navigationMatch'

const platformGroups = getAdminNavigationGroups({ permissions: [], roles: [], isPlatformAdmin: true, mode: 'platform_view' })

describe('admin navigation destination', () => {
  it.each([
    ['/admin', '/admin'],
    ['/admin/mail-review/message-a', '/admin/mail-review'],
    ['/admin/customers/customer-1', '/admin/customers'],
    ['/admin/customers/intake', '/admin/customers/intake'],
    ['/admin/ediel/test-center/invoice-test', '/admin/ediel/test-center/invoice-test'],
    ['/admin/billing/integrations', '/admin/billing/integrations'],
    ['/admin/customers-other', null],
    ['/unknown', null],
  ])('matches %s to the most specific visible destination', (pathname, expected) => {
    expect(findActiveAdminNavigationHref(pathname, platformGroups)).toBe(expected)
  })

  it('shows the CRL source page only to the platform superadmin, never to a company admin', () => {
    const href = '/admin/ediel/certificate-trust/certificates'
    const hrefs = (permissions: string[], isPlatformAdmin: boolean) => getAdminNavigationGroups({ permissions, roles: isPlatformAdmin ? [] : ['company_admin'], isPlatformAdmin, mode: 'company_view' }).flatMap(g => g.items.map(i => i.href))
    expect(hrefs(['communication.write'], false)).not.toContain(href)
    expect(hrefs(['communication.write'], true)).toContain(href)
    const groups = getAdminNavigationGroups({ permissions: ['communication.write'], roles: [], isPlatformAdmin: true, mode: 'company_view' })
    expect(findActiveAdminNavigationHref(href, groups)).toBe(href)
    expect(findActiveAdminNavigationHref('/admin/ediel/certificate-trust', groups)).toBe('/admin/ediel/certificate-trust')
  })

  it('uses only destinations allowed for the current tenant and live access', () => {
    const groups = getAdminNavigationGroups({ permissions: ['customers.read'], roles: [], isPlatformAdmin: false, isCompanyLiveEnabled: false })
    expect(findActiveAdminNavigationHref('/admin/customers/customer-1', groups)).toBe('/admin/customers')
    expect(findActiveAdminNavigationHref('/admin/platform/security', groups)).toBeNull()
    expect(findActiveAdminNavigationHref('/admin/operations/switches', groups)).toBeNull()
  })

  it('denies platform-only destinations even with matching company-admin permissions', () => {
    const destination = { key: 'users', label: 'Användare', href: '/admin/users', platformOnly: true, requiredPermissions: ['users.write'] }
    const companyAdmin = { permissions: ['users.write', 'roles.manage'], roles: ['company_admin'], isPlatformAdmin: false }
    expect(canAccessAdminNavigationItem(destination, companyAdmin)).toBe(false)
    expect(canAccessAdminNavigationItem(destination, { ...companyAdmin, isPlatformAdmin: true })).toBe(true)
  })
})
