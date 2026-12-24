'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { positiveInteger, selfBillingRpc, selfBillingError } from '@/lib/production/selfBilling'

export async function saveSelfBillingSettingsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const field = (key:string) => String(form.get(key) ?? '').trim()
  const companyId = field('company_id')
  const path = '/admin/companies/'+encodeURIComponent(companyId)
  const termsText = field('termsText'), approvalMethod = field('approvalMethod'), approvalInstructions = field('approvalInstructions')
  const objectionDays = positiveInteger(field('objectionDays')), objectionInstructions = field('objectionInstructions')
  try {
    if (!companyId || !termsText || !approvalInstructions || !['silent','explicit'].includes(approvalMethod) ||
      (approvalMethod === 'silent' && (!objectionDays || !objectionInstructions || field('objectionFrom') !== 'issuedOn'))) throw new Error('self_billing_settings_invalid')
    await selfBillingRpc('ediel_save_self_billing_settings_v1',{p_company_id:companyId,p_actor_user_id:admin.userId,p_settings:{
      termsText,approvalMethod,approvalInstructions,...(approvalMethod==='silent'?{objectionDays,objectionInstructions,objectionFrom:'issuedOn'}:{}),
    }})
  } catch (error) { redirect(path+'?error='+encodeURIComponent(selfBillingError(error))+'#self-billing') }
  revalidatePath(path)
  redirect(path+'?success='+encodeURIComponent('Villkoren för självfakturering är sparade.')+'#self-billing')
}
