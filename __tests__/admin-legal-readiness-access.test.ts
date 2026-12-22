import { beforeEach, describe, expect, it, vi } from 'vitest'

const guards = vi.hoisted(() => ({ requirePlatformAdminAccess: vi.fn(), requireAdminPageKeyAccess: vi.fn() }))
const overview = vi.hoisted(() => ({ listTenantLegalReadiness: vi.fn(async () => []), listFailedWebsiteApplications: vi.fn(async () => []) }))
vi.mock('@/lib/admin/guards', () => guards)
const operations = vi.hoisted(() => ({ listCompanyOperationsGaps: vi.fn(async () => []) }))
vi.mock('@/lib/legal/legalReadinessOverview', () => overview)
vi.mock('@/lib/legal/companyOperationsGaps', () => operations)
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))

import { ADMIN_PAGE_ACCESS, ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { getAdminNavigationGroups } from '@/lib/admin/navigation'
import LegalReadinessPage from '@/app/admin/platform/legal-readiness/page'

describe('platform.legal_readiness access', () => {
  beforeEach(() => {
    guards.requirePlatformAdminAccess.mockReset()
    guards.requireAdminPageKeyAccess.mockReset()
    overview.listTenantLegalReadiness.mockClear()
    overview.listFailedWebsiteApplications.mockClear()
  })

  it('has its own platform requirement', () => {
    expect(ADMIN_PAGE_ACCESS['platform.legal_readiness']).toEqual({ allOf: ['tenants.write'] })
  })

  it('nav link uses the dedicated pageKey, not the go-live key', () => {
    const items = getAdminNavigationGroups({ permissions: [], roles: ['super_admin'], isPlatformAdmin: true }).flatMap((g) => g.items)
    const item = items.find((i) => i.href === '/admin/platform/legal-readiness')
    expect(item?.pageKey).toBe('platform.legal_readiness')
  })

  it('page is guarded by its own pageKey and loads nothing when the guard denies', async () => {
    guards.requireAdminPageKeyAccess.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(LegalReadinessPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(guards.requireAdminPageKeyAccess).toHaveBeenCalledWith('platform.legal_readiness')
    expect(overview.listTenantLegalReadiness).not.toHaveBeenCalled()
    expect(overview.listFailedWebsiteApplications).not.toHaveBeenCalled()
    expect(operations.listCompanyOperationsGaps).not.toHaveBeenCalled()
  })

  it('no non-platform role profile sees the link', () => {
    for (const [role, profile] of Object.entries(ROLE_PERMISSION_PROFILES)) {
      if (role === 'super_admin') continue
      const items = getAdminNavigationGroups({ permissions: profile.permissions, roles: [role], isPlatformAdmin: false }).flatMap((g) => g.items)
      expect(items.map((i) => i.href), role).not.toContain('/admin/platform/legal-readiness')
    }
  })
})
