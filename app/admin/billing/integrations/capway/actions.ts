'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { readSubmittedCodes } from '@/lib/billing/capwayCodes'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { isUuid } from '@/lib/validation/uuid'

export async function saveCapwayCodes(form: FormData) {
  const path = '/admin/billing/integrations/capway'
  const { data: { user } } = await (await createSupabaseServerClient()).auth.getUser()
  if (!user) throw Error('Logga in igen.')
  const companyId = await requireOperationalCompanyId(user.id)
  const actor = await requireCompanyOperationalActionAccess(companyId, { anyOf: ['billing_underlay.export', 'pricing.write'] })
  if (actor.userId !== user.id || form.get('company') !== companyId ||
    (!actor.isPlatformAdmin && actor.companyId !== companyId)) throw Error('Kontrollera det valda bolaget.')
  await requireCompanyOperationalForWrites(companyId)
  const codes = readSubmittedCodes(form)
  if (!codes) redirect(path + '?result=invalid')
  const connection = String(form.get('connection') ?? '')
  const environment = form.get('environment')
  let saved = false
  if (isUuid(connection) && (environment === 'test' || environment === 'production')) {
    try {
      const { data, error } = await supabaseService.rpc('gridex_save_capway_codes_v1' as never, {
        p_company_id: companyId, p_actor_user_id: user.id, p_connection_id: connection, p_environment: environment,
        p_expected_at: form.get('version'), p_codes: codes,
      } as never)
      saved = !error && data === true
    } catch (error) { unstable_rethrow(error) }
  }
  revalidatePath(path)
  redirect(path + '?result=' + (saved ? 'saved' : 'changed'))
}
