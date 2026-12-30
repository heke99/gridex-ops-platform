'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { approveIssuer, revokeIssuer } from '@/lib/ediel/security/issuerReview'

const path='/admin/ediel/certificate-trust/platform'

export async function approveIssuerAction(request:unknown) {
  const {userId,roles,isPlatformAdmin}=await requirePlatformAdminActionAccess()
  if(isPlatformAdmin!==true && !roles?.some(isPlatformSuperAdminRole)) return {ok:false}
  try { await approveIssuer(userId,request) } catch { return {ok:false} }
  revalidatePath(path)
  return {ok:true}
}

export async function revokeIssuerAction(request:unknown) {
  const {userId,roles,isPlatformAdmin}=await requirePlatformAdminActionAccess()
  if(isPlatformAdmin!==true && !roles?.some(isPlatformSuperAdminRole)) return {ok:false}
  try { await revokeIssuer(userId,request) } catch { return {ok:false} }
  revalidatePath(path)
  return {ok:true}
}
