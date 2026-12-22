'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { saveAlarmMailSettings } from '@/lib/ediel/operations/alarmMail'
import { isUuid } from '@/lib/validation/uuid'

const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' ? value.trim() : '' }

export async function saveAlarmMailSettingsAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const recipientEmail = text(form, 'recipientEmail'), sendingCompanyId = text(form, 'sendingCompanyId')
  const outcome = isUuid(sendingCompanyId) ? await saveAlarmMailSettings({ recipientEmail, sendingCompanyId, actorUserId: operator.userId }) : 'invalid'
  revalidatePath('/admin/ediel/settings')
  redirect(`/admin/ediel/settings?alarmMail=${outcome}#larm-via-epost`)
}
