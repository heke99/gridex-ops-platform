'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { inCompanyView } from './mail-freeze'

export async function changePause(stop: boolean, revision: number, _previous: string, form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  if (!admin.roles?.some(isPlatformSuperAdminRole) || await inCompanyView()) {
    return 'Endast en superadministratör i plattformsvyn kan ändra stoppet.'
  }
  const reason = form.get('reason')
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) return 'Ange en orsak på högst 500 tecken.'
  if (form.get('confirm') !== 'yes') return 'Bekräfta att ändringen gäller alla bolag.'
  if (typeof stop !== 'boolean' || !Number.isSafeInteger(revision) || revision < 0) return 'Ladda om sidan.'
  try {
    const db = await createSupabaseServerClient() as unknown as {
      rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: number | null; error: unknown }>
    }
    const { data, error } = await db.rpc('gridex_set_outbound_pause_v1', {
      p_stop: stop, p_expected: revision, p_confirm: true, p_reason: reason.trim(),
    })
    if (error || data !== revision + 1) throw Error('pause_unconfirmed')
  } catch {
    return 'Ändringen kunde inte bekräftas. Ladda om sidan och kontrollera läget.'
  }
  revalidatePath('/admin/platform/go-live')
  return ''
}
