'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { selfBillingError } from '@/lib/production/selfBilling'
import { saveSelfBillingTerms } from '@/lib/production/settingsCommands'

export async function saveSelfBillingSettingsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = String(form.get('company_id') ?? '').trim(), path = '/admin/companies/'+encodeURIComponent(companyId)
  const problem = await saveSelfBillingTerms({ companyId, actorUserId: admin.userId }, form).catch(selfBillingError)
  if (problem) redirect(path+'?error='+encodeURIComponent(problem)+'#self-billing')
  revalidatePath(path)
  redirect(path+'?success='+encodeURIComponent('Villkoren för självfakturering är sparade.')+'#self-billing')
}
