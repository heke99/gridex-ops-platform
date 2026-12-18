import { cache } from 'react'
import { requireAdminApiAccess } from '@/lib/admin/apiGuards'
import { supabaseService } from '@/lib/supabase/service'
import { isCompanyVisibleInTenantWorkspace } from '@/lib/tenant/lifecycle'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'

/** Shortcuts shown only when the target page's own guard admits the user. */
export type DashboardLinks = { operations: boolean; customers: boolean; companySettings: boolean }

type DashboardAccess =
  | { status: 'allowed'; isPlatformAdmin: boolean; companyName: string | null; links?: DashboardLinks }
  | { status: 'denied' }
  | { status: 'unavailable' }

export const getDashboardAccess = cache(async (userId: string): Promise<DashboardAccess> => {
  try {
    const { guard, response } = await requireAdminApiAccess()
    if (!guard) return { status: response.status === 403 ? 'denied' : 'unavailable' }
    if (guard.userId !== userId) return { status: 'unavailable' }

    if (guard.isPlatformAdmin) {
      return { status: 'allowed', isPlatformAdmin: true, companyName: null, links: { operations: true, customers: true, companySettings: true } }
    }
    if (!guard.companyId) return { status: 'denied' }

    const { data, error } = await supabaseService
      .from('companies')
      .select('id,name,status')
      .eq('id', guard.companyId)
      .maybeSingle()

    if (error || !data || data.id !== guard.companyId) {
      console.warn('[dashboard] Authorized workspace company could not be verified')
      return { status: 'unavailable' }
    }
    if (!isCompanyVisibleInTenantWorkspace(data.status)) return { status: 'denied' }

    const can = (key: Parameters<typeof getAdminPageRequirement>[0]) =>
      hasPermissionRequirement(guard.permissions, getAdminPageRequirement(key))
    return {
      status: 'allowed',
      isPlatformAdmin: false,
      companyName: data.name,
      links: { operations: can('operations.control_tower'), customers: can('customers.list'), companySettings: can('company.settings') },
    }
  } catch {
    console.warn('[dashboard] Staff workspace access could not be verified')
    return { status: 'unavailable' }
  }
})
