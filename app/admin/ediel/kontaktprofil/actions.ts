'use server'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

export async function saveContact(form:FormData) {
  const {userId} = await requirePlatformAdminActionAccess()
  const field = (name:string)=>String(form.get(name)??'').trim()
  const company = field('company')
  if (!isUuid(company)) redirect('/admin/ediel/ny-elhandlare')
  const type = field('recipient')
  const url = '/admin/ediel/kontaktprofil?company='+company+'&recipient='+encodeURIComponent(type)
  const {error} = await supabaseService.rpc('gridex_admin_save_ediel_contact_v1',{
    p_company_id:company,p_recipient_type:type,p_contact_name:field('name'),p_contact_email:field('email'),p_actor_user_id:userId,
  })
  redirect(url+(error?'&error=1':'&saved=1'))
}
