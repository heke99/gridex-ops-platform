import {
  canOpenCustomerDetail,
  getAdminPageRequirement,
  hasPermissionRequirement,
  isPlatformOnlyPageKey,
} from '@/lib/admin/accessModel'
import { ADMIN_PATH_ACCESS, adminHrefPath, findAdminPathPattern, type AdminPathAccess } from '@/lib/admin/adminPathAccess'

type LinkContext = { permissions: string[]; isPlatformAdmin?: boolean }

function accessAllows(permissions: string[], access: AdminPathAccess, depth = 0): boolean {
  switch (access.kind) {
    case 'pageKey':
      // requireAdminPageKeyAccess sends every company role away from a platform-only key.
      if (isPlatformOnlyPageKey(access.pageKey)) return false
      return hasPermissionRequirement(permissions, getAdminPageRequirement(access.pageKey))
    case 'requirement':
      return access.requirements.every((requirement) => hasPermissionRequirement(permissions, requirement))
    case 'customerCard':
      return canOpenCustomerDetail(permissions)
    case 'platform':
      return false
    case 'database':
      return true
    case 'redirect': {
      const target = ADMIN_PATH_ACCESS[access.to]
      return depth < 3 && target !== undefined && accessAllows(permissions, target, depth + 1)
    }
  }
}

/**
 * Whether a staff member would be let in by the page behind an internal admin link. The query
 * string and fragment are ignored. For a company role, an admin path without a registered page and
 * anything that is not a root-relative path are never linked; other root-relative paths (e.g.
 * /retention) are left to their own area.
 */
export function canOpenAdminHref(context: LinkContext, href: string): boolean {
  if (context.isPlatformAdmin) return true
  // Only root-relative paths: not "https://…", "//host/…", "/\\host/…" or "admin/…".
  if (!/^\/(?![/\\])/.test(href)) return false
  const path = adminHrefPath(href)
  if (path !== '/admin' && !path.startsWith('/admin/')) return true
  const pattern = findAdminPathPattern(path)
  return pattern !== null && accessAllows(context.permissions, ADMIN_PATH_ACCESS[pattern])
}
