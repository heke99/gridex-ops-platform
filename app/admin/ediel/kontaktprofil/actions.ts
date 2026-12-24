'use server'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

export async function saveContact(form:FormData) {
  const {userId,roles} = await requirePlatformAdminActionAccess()
  const field = (name:string)=>String(form.get(name)??'').trim()
  const company = field('company')
  const env = field('environment')
  if (!isUuid(company) || !['test','production'].includes(env)) redirect('/admin/ediel/ny-elhandlare')
  const type = field('recipient')
  const url = '/admin/ediel/kontaktprofil?company='+company+'&environment='+env+'&recipient='+encodeURIComponent(type)
  const contact = {p_contact_name:field('name'),p_contact_email:field('email'),p_contact_phone:field('phone'),p_actor_user_id:userId}
  if (type==='Nätföretag' && (!roles.some(isPlatformSuperAdminRole) || !isUuid(field('actor')))) redirect(url+'&error=1')
  const {error} = type==='Nätföretag'
    ? await supabaseService.rpc('gridex_admin_save_network_contact_v1',{...contact,p_environment:env,p_actor_id:field('actor')})
    : await supabaseService.rpc('gridex_admin_save_ediel_contact_v2',{
        ...contact,p_company_id:company,p_recipient_type:type,p_return_email:field('return_email')||null,
      })
  redirect(url+(error?'&error=1':'&saved=1'))
}
