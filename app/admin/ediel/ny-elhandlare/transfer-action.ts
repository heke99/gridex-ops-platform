'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

type TransferResult = { ok: boolean; message: string }

export async function transferAgent(_previous: TransferResult | null, form: FormData): Promise<TransferResult> {
  const { userId } = await requirePlatformAdminActionAccess()
  const company = String(form.get('company_id'))
  const env = form.get('environment')
  if (!isUuid(company) || (env !== 'test' && env !== 'production')) return { ok:false, message:'Välj bolag och miljö på nytt.' }
  let notice: string, change: string
  try {
    notice = strictIsoDate(form.get('notice_on'))
    change = strictIsoDate(form.get('change_on'))
  } catch {
    return { ok:false, message:'Ange anmälningsdag och bytesdag.' }
  }
  const { error } = await supabaseService.rpc('gridex_admin_transfer_agent_v1',{
    p_company_id:company, p_environment:env, p_notice_on:notice, p_change_on:change, p_actor_user_id:userId,
  })
  if (error) {
    const next = error.message.match(/^agent_first_possible_day (\d{4}-\d{2}-\d{2})$/)?.[1]
    if (next) return { ok:false, message:`Första möjliga bytesdag är ${next}.` }
    if (error.message.startsWith('platform_agent_')) return { ok:false, message:'Plattformen saknar ett verifierat ombud för miljön på bytesdagen.' }
    if (error.message === 'agent_invalid_notice') return { ok:false, message:'Kontrollera anmälningsdagen. Den får inte ligga i framtiden.' }
    if (error.message === 'agent_transfer_previous_open') return { ok:false, message:'Registrera avslutet för det tidigare ombudet. Första dagen utan det uppdraget ska vara bytesdagen.' }
    if (error.message === 'agent_mandate_overlap') return { ok:false, message:'Ett uppdrag finns redan under perioden.' }
    return { ok:false, message:'Bytet kunde inte sparas. Kontrollera bolagets profil och eget Ediel-id.' }
  }
  revalidatePath('/admin/ediel/ny-elhandlare')
  revalidatePath('/admin/ediel/ombud')
  return { ok:true, message:'Bytet är registrerat. Det nya uppdraget är avstängt.' }
}
