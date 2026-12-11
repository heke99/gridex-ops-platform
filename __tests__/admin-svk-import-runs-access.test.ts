import { beforeEach, describe, expect, it, vi } from 'vitest'

const guards = vi.hoisted(() => ({ requirePlatformAdminAccess: vi.fn(), requireAdminPageKeyAccess: vi.fn() }))
vi.mock('@/lib/admin/guards', () => guards)
vi.mock('@/lib/energy/svkImportRunStatus', () => ({ loadSvkImportRunStatus: vi.fn(async () => ({ rows: [], actionCount: 0 })) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))

import { ADMIN_PAGE_ACCESS, ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { getAdminNavigationGroups } from '@/lib/admin/navigation'
import SvkImportRunsPage from '@/app/admin/platform/svk-import-runs/page'

describe('platform.svk_import_runs access', () => {
  beforeEach(() => { guards.requirePlatformAdminAccess.mockReset(); guards.requireAdminPageKeyAccess.mockReset() })

  it('has its own platform requirement, not the go-live key', () => {
    expect(ADMIN_PAGE_ACCESS['platform.svk_import_runs']).toEqual({ allOf: ['tenants.write'] })
  })

  it('page is guarded by its own pageKey and stops when the guard denies', async () => {
    guards.requireAdminPageKeyAccess.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(SvkImportRunsPage({})).rejects.toThrow('NEXT_REDIRECT')
    expect(guards.requireAdminPageKeyAccess).toHaveBeenCalledWith('platform.svk_import_runs')
  })

  it('no non-platform role profile sees the link', () => {
    for (const [role, profile] of Object.entries(ROLE_PERMISSION_PROFILES)) {
      if (role === 'super_admin') continue
      const items = getAdminNavigationGroups({ permissions: profile.permissions, roles: [role], isPlatformAdmin: false }).flatMap((g) => g.items)
      expect(items.map((i) => i.href), role).not.toContain('/admin/platform/svk-import-runs')
    }
  })
})
