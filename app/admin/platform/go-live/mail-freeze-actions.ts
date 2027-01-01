'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { inCompanyView, platformMailState } from './mail-freeze'

export async function changeMailFreeze(frozen: boolean, updatedAt: string, _previous: string, form: FormData) {
  await requirePlatformAdminActionAccess()
  if (await inCompanyView()) return 'Byt till plattformsvyn för att ändra mejlspärren.'
  const reason = form.get('reason')
  if (typeof frozen !== 'boolean' || typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) {
    return 'Ladda om sidan och kontrollera läget igen.'
  }
  if (form.get('confirmation') !== 'yes') return 'Bekräfta att ändringen gäller alla bolag.'
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) return 'Ange en orsak på högst 500 tecken.'
  try {
    await platformMailState({ frozen, updatedAt, reason: reason.trim() })
  } catch (error) {
    if (error instanceof Error && error.message.includes('mail_freeze_changed')) {
      return 'Någon har redan ändrat spärren. Ladda om sidan och kontrollera det nya läget.'
    }
    return 'Ändringen kunde inte bekräftas. Ladda om och kontrollera läget innan du försöker igen.'
  }
  revalidatePath('/admin/platform/go-live')
  revalidatePath('/admin/system-health')
  return ''
}
