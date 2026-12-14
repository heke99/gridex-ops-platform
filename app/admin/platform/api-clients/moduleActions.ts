'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { API_MODULES } from '@/lib/integrations/apiModules'
import { apiModuleCapabilityCode } from '@/lib/integrations/apiModuleGate'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Turns API modules on or off for one company. A module that is off gets a
 * company_capabilities row with enabled = false; turning it on removes that
 * row, which restores the default (on).
 */
export async function setCompanyApiModulesAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  const companyId = String(formData.get('companyId') ?? '').trim()
  if (!UUID.test(companyId)) throw new Error('Företag saknas.')

  const { data: company, error: companyError } = await supabaseService
    .from('companies')
    .select('id')
    .eq('id', companyId)
    .maybeSingle()
  if (companyError) throw companyError
  if (!company) throw new Error('Företaget hittades inte.')

  const enabled = new Set(formData.getAll('enabledModules').map(String))
  const disabled = API_MODULES.filter((module) => !enabled.has(module.moduleKey)).map((module) => module.moduleKey)
  const now = new Date().toISOString()

  if (disabled.length > 0) {
    const { error } = await supabaseService
      .from('company_capabilities')
      .upsert(disabled.map((moduleKey) => ({
        company_id: companyId,
        capability_code: apiModuleCapabilityCode(moduleKey),
        enabled: false,
        readiness_status: 'disabled',
        configuration: { source: 'admin_api_modules_v1' },
        updated_by: context.userId,
        updated_at: now,
      })), { onConflict: 'company_id,capability_code' })
    if (error) throw error
  }

  const turnedOn = API_MODULES.filter((module) => enabled.has(module.moduleKey)).map((module) => apiModuleCapabilityCode(module.moduleKey))
  if (turnedOn.length > 0) {
    const { error } = await supabaseService
      .from('company_capabilities')
      .delete()
      .eq('company_id', companyId)
      .in('capability_code', turnedOn)
    if (error) throw error
  }

  const { error: auditError } = await supabaseService.from('audit_logs').insert({
    company_id: companyId,
    actor_user_id: context.userId,
    entity_type: 'company',
    entity_id: companyId,
    action: 'company.api_modules_updated',
    old_values: null,
    new_values: null,
    metadata: { disabled_modules: disabled },
  })
  if (auditError) throw auditError

  revalidatePath(`/admin/companies/${companyId}`)
}
