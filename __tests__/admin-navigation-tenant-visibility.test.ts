import { describe, expect, it } from 'vitest'
import { getAdminNavigationGroups } from '@/lib/admin/navigation'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'

const hrefs = (context: Parameters<typeof getAdminNavigationGroups>[0]) =>
  getAdminNavigationGroups(context).flatMap((group) => group.items.map((item) => item.href))

const tenant = { permissions: ROLE_PERMISSION_PROFILES.company_admin.permissions, roles: ['company_admin'], isPlatformAdmin: false }

describe('tenant navigation visibility', () => {
  it('shows portfolio overview to a regular tenant but no white-label or Ediel source pages', () => {
    const visible = hrefs(tenant)
    expect(visible).toContain('/admin/analytics/portfolio')
    expect(visible).not.toContain('/admin/mail-review')
    expect(visible.some((href) => href.startsWith('/admin/whitelabel'))).toBe(false)
    expect(visible).not.toContain('/admin/ediel/requested-changes')
    expect(visible).not.toContain('/admin/ediel/regulated-supply')
    expect(visible).not.toContain('/admin/ediel/customer-source-agreements')
    const cases = getAdminNavigationGroups(tenant).find((group) => group.key === 'cases')
    // GDPR (ägarbeslut 2026-12-02): företagsadministratören har customers.erasure.execute.
    expect(cases?.items.map((item) => item.href)).toEqual(['/admin/customer-cases', '/admin/messages', '/admin/gdpr'])
  })

  it('shows white-label pages only to the white-label owner, not to platform admins in company view', () => {
    const owner = hrefs({ permissions: ROLE_PERMISSION_PROFILES.white_label_platform_admin.permissions, roles: ['white_label_platform_admin'], isPlatformAdmin: false })
    expect(owner).toContain('/admin/whitelabel/portfolio')
    const platformInCompanyView = hrefs({ permissions: ROLE_PERMISSION_PROFILES.super_admin.permissions, roles: ['super_admin'], isPlatformAdmin: true, mode: 'company_view' })
    expect(platformInCompanyView.some((href) => href.startsWith('/admin/whitelabel'))).toBe(false)
  })

  it('links the SVK import status page for platform admins only', () => {
    const platform = hrefs({ permissions: ROLE_PERMISSION_PROFILES.super_admin.permissions, roles: ['super_admin'], isPlatformAdmin: true, mode: 'platform_view' })
    expect(platform).toContain('/admin/platform/svk-import-runs')
    expect(hrefs(tenant)).not.toContain('/admin/platform/svk-import-runs')
    const item = getAdminNavigationGroups({ permissions: ROLE_PERMISSION_PROFILES.super_admin.permissions, roles: ['super_admin'], isPlatformAdmin: true, mode: 'platform_view' })
      .flatMap((group) => group.items).find((entry) => entry.href === '/admin/platform/svk-import-runs')
    expect(item?.pageKey).toBe('platform.svk_import_runs')
  })
})
