'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { saveWrongRecipientErasureSetting } from '@/lib/ediel/operations/wrongRecipientErasure'

export async function saveWrongRecipientErasureAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const enabled = form.get('enabled'), reason = form.get('reason')
  const outcome = (enabled === 'true' || enabled === 'false') && typeof reason === 'string'
    ? await saveWrongRecipientErasureSetting({ enabled: enabled === 'true', reason, actorUserId: operator.userId }) : 'invalid'
  revalidatePath('/admin/ediel/settings')
  redirect(`/admin/ediel/settings?felMottagare=${outcome}#fel-mottagare`)
}
