import { cookies } from 'next/headers'
import type { GuardResult } from '@/lib/admin/guards'
import { ADMIN_NAVIGATION_MODE_COOKIE, normalizeAdminNavigationMode } from '@/lib/admin/navigationPreferences'
import { resolveAdminTenantReadScope, type AdminTenantReadScope } from '@/lib/tenant/adminScope'

/**
 * Read scope for a registry that must match the visible workspace (UI01.05).
 * A platform admin who works in company view with a canonically selected company
 * reads only that company, as the shell shows. Platform view, or company view
 * before a selection, keeps the global platform read. This only ever narrows the
 * platform scope; company handlers keep resolveAdminTenantReadScope unchanged.
 * The layout uses the same default (platform view) when no mode is stored.
 */
export async function resolveAdminWorkspaceReadScope(
  admin: Pick<GuardResult, 'userId' | 'roles' | 'permissions'> & Partial<Pick<GuardResult, 'companyId' | 'isPlatformAdmin'>>,
): Promise<AdminTenantReadScope> {
  const scope = await resolveAdminTenantReadScope(admin)
  if (!scope.isPlatformAdmin) return scope
  const selectedCompanyId = typeof admin.companyId === 'string' && admin.companyId.trim() ? admin.companyId : null
  if (!selectedCompanyId) return scope
  const mode = normalizeAdminNavigationMode((await cookies()).get(ADMIN_NAVIGATION_MODE_COOKIE)?.value) ?? 'platform_view'
  return mode === 'company_view' ? { ...scope, companyId: selectedCompanyId } : scope
}
