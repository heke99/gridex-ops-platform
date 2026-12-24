'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

const page = '/admin/ediel/ny-elhandlare'

export async function saveAreasAction(form: FormData) {
  const { userId } = await requirePlatformAdminActionAccess()
  const company = String(form.get('company_id'))
  const env = form.get('environment')
  if (!isUuid(company) || (env !== 'test' && env !== 'production')) redirect(page)
  const url = page + '?' + new URLSearchParams({ company, environment: env, step: 'Balansansvar' })
  const raw = form.get('codes')
  const codes = typeof raw === 'string' ? raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
  if (!codes.length || codes.some(code => code.length > 35)) redirect(url + '&error=areas')
  const { error } = await supabaseService.rpc('gridex_admin_set_supplier_areas_v1', {
    p_company_id: company, p_environment: env, p_codes: codes, p_actor_user_id: userId,
  })
  if (error) redirect(url + '&error=areas')
  revalidatePath(page)
  redirect(url + '&saved=1')
}
