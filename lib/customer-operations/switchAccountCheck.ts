import 'server-only'
import { isPlatformAdminContext, type GuardResult } from '@/lib/admin/guards'
import { validateAutomationUserConfig } from '@/lib/customer-operations/automationConfig'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { isCompanyWritableInTenantWorkspace } from '@/lib/tenant/lifecycle'

/** Diagnostic only. No job claim, delegation, sending authority or access to other tenants. */
export async function checkSelectedSwitchAccount(admin: GuardResult) {
  // The page supplies the server-verified requireAdminPageAccess context.
  // Never accept a context, actor or company selected through form data.
  if (!isPlatformAdminContext(admin)) throw new Error('forbidden')
  try {
    if (!admin.companyId) return 'select_company'
    const scope = await resolveAdminSelectedCompanyReadScope(admin)
    if (!scope.isPlatformAdmin || scope.companyId !== admin.companyId) return 'unverified'
    const companyId = scope.companyId
    const account = await validateAutomationUserConfig()
    if (!account.ok || !account.userId) {
      return account.issue === 'verification_unavailable' ? 'unverified' : 'account_invalid'
    }
    const actorUserId = account.userId
    await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
    const [company, operations] = await Promise.all([
      tenantDb(companyId).unscoped().from('companies').select('id,status,is_active').eq('id', companyId).maybeSingle(),
      supabaseService.rpc('gridex_actor_has_company_permission', {
        p_actor_user_id: actorUserId, p_company_id: companyId, p_permission: 'operations.write',
      }),
    ])
    if (company.error || operations.error || company.data?.id !== companyId ||
        typeof operations.data !== 'boolean') return 'unverified'
    if (company.data.is_active !== true || !isCompanyWritableInTenantWorkspace(company.data.status)) return 'company_inactive'
    return operations.data ? 'account_verified' : 'operations_denied'
  } catch (error) {
    if (error instanceof EdielExecutionFailure && error.disposition.kind === 'security_quarantine') {
      if (error.disposition.code === 'EDIEL_TENANT_ACTOR_FORBIDDEN') return 'membership_required'
      if (error.disposition.code === 'EDIEL_TENANT_PERMISSION_FORBIDDEN') return 'communication_denied'
    }
    return 'unverified'
  }
}
