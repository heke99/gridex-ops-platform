'use server'

import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'

export async function confirmChangesAction(form:FormData):Promise<{receipt:string}|{error:string}> {
  const access=await requirePlatformAdminActionAccess().catch(()=>null)
  if (!access?.userId || !access.roles.some(isPlatformSuperAdminRole)) {
    return {error:'Bara en inloggad superadmin får godkänna registerändringar.'}
  }
  const input=z.tuple([z.tuple([z.uuid()]),z.tuple([z.string().regex(/^[0-9a-f]{64}$/)]),z.tuple([z.literal('yes')])])
    .safeParse(form instanceof FormData ? ['previewId','reference','reviewed'].map(key=>form.getAll(key)) : null)
  if (!input.success) return {error:'Jämför filen igen och bekräfta att du granskat ändringarna.'}
  const [[id],[reference]]=input.data
  try {
    const {confirmElectricityChanges}=await import('@/lib/actor-registry/confirmElectricityChanges')
    return {receipt:await confirmElectricityChanges(access.userId,id,reference)}
  } catch {
    return {error:'Det gick inte att bekräfta att ändringarna sparades. Vänta ett par minuter och ladda om sidan. Där syns om det sparades.'}
  }
}
