'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { approveSendReview } from '@/lib/ediel/registrySendApproval'

export async function approveSendingAction(input:unknown) {
  const {userId,roles,isPlatformAdmin}=await requirePlatformAdminActionAccess()
  if(isPlatformAdmin!==true && !roles?.some(isPlatformSuperAdminRole)) return {status:'unavailable'} as const
  try {
    const result=await approveSendReview(userId,input)
    revalidatePath('/admin/ediel/certificate-trust/platform')
    return result.status==='approved' ? {status:result.status,count:result.count,repeated:result.repeated} as const : result
  } catch { return {status:'unavailable'} as const }
}
