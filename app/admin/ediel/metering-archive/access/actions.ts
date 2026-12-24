'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/validation/uuid'
import { archiveContext } from '../accessContext'

const path = '/admin/ediel/metering-archive/access'
export async function changeArchiveAccess(form: FormData) {
  const context = await archiveContext()
  const target = form.get('userId')
  const flag = form.get('enabled')
  if (!context?.owner || form.get('ownerId') !== context.userId || form.get('companyId') !== context.companyId ||
      typeof target !== 'string' || !isUuid(target) || target.toLowerCase() === context.userId ||
      (flag !== 'true' && flag !== 'false')) redirect(path + '?error=access')
  const enabled = flag === 'true'
  const { companyId, userId } = context
  let ok = false
  try {
    const actor = await requireCompanyOperationalActionAccess(companyId)
    if (actor.userId === userId && actor.companyId === companyId) {
      const db = await createSupabaseServerClient()
      const { data, error } = await db.rpc('gridex_set_metering_archive_access_v1', {
        p_company_id: companyId, p_user_id: target, p_enabled: enabled,
      })
      ok = !error && data?.companyId === companyId && data.userId === target &&
        data.enabled === enabled && typeof data.changed === 'boolean'
    }
  } catch {
    ok = false
  }
  if (!ok) redirect(path + '?error=access')
  revalidatePath(path)
  redirect(path + (enabled ? '?ok=granted' : '?ok=revoked'))
}
