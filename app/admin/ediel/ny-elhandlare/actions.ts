'use server'

import {isPlatformSuperAdminRole} from '@/lib/rbac/roleKeys'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { retryProductionApprovalAfterSave } from '@/lib/ediel/productionApprovalRetry'
import { DEFAULT_SUPPLIER_CAPABILITIES } from '@/lib/ediel/tenant/supplierOnboarding'
import { supabaseService as db } from '@/lib/supabase/service'
import { stockholmLocalToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/ediel/ny-elhandlare'

export async function onboardSupplierAction(form: FormData) {
  const { userId } = await requirePlatformAdminActionAccess()
  const company = String(form.get('company_id'))
  const environment = String(form.get('environment'))
  if (!isUuid(company) || !['test','production'].includes(environment)) redirect(PAGE)
  const url = PAGE+'?company='+company+'&environment='+environment
  const day = String(form.get('valid_from') ?? '')
  try { if (day) strictIsoDate(day) } catch { redirect(url+'&error=identity') }
  if (environment === 'production') retryProductionApprovalAfterSave(company)
  const draft = {
    path: String(form.get('path') ?? ''),
    validFrom: day,
    roles: form.getAll('roles').filter(role => role==='electricity_supplier'||role==='energy_service_company'),
  }
  if (!['new','transfer'].includes(draft.path)) redirect(url+'&error=path')
  const { error } = await db.from('ediel_supplier_drafts').upsert({
    company_id:company, environment, actor_user_id:userId, draft,
  }, {onConflict:'company_id,environment,actor_user_id'})
  if (error) redirect(url+'&error=draft')
  if (form.get('intent') !== 'prepare') redirect(url+'&saved=1')
  const actorId = String(form.get('actor_id'))
  if (!isUuid(actorId) || !draft.roles.length || !draft.validFrom) redirect(url+'&error=identity')
  let validFrom: string
  try {
    const [year,month,day] = strictIsoDate(draft.validFrom).split('-').map(Number)
    validFrom = stockholmLocalToUtc({year,month,day}).toISOString()
  } catch { redirect(url+'&error=identity') }
  const result = await db.rpc('gridex_admin_prepare_supplier_v2',{
    p_company_id:company,p_actor_user_id:userId,
    p_payload:{...draft,environment,actorId,validFrom,capabilities:DEFAULT_SUPPLIER_CAPABILITIES},
  })
  if (result.error) redirect(url+'&error=identity')
  revalidatePath(PAGE)
  redirect(url+'&prepared=1')
}

export async function saveAgentSetting(form: FormData) {
  const {roles,userId} = await requirePlatformAdminActionAccess()
  const env = String(form.get('environment'))
  const id = String(form.get('ediel_id')).trim()
  if (!roles.some(isPlatformSuperAdminRole) || !['test','production'].includes(env)) redirect(PAGE)
  const {error} = await db.rpc('gridex_admin_set_platform_agent_v1',{
    p_environment:env,p_ediel_id:id,p_actor_user_id:userId,
  })
  revalidatePath(PAGE)
  const query = new URLSearchParams({environment:env})
  const company = String(form.get('company_id') ?? '')
  if (isUuid(company)) query.set('company',company)
  query.set(error?'agentError':'agentSaved','1')
  redirect(PAGE+'?'+query)
}
