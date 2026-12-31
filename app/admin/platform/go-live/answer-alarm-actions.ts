'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { saveAnswerAlarmRecipient } from '@/lib/ediel/operations/answerAlarm'
import { isUuid } from '@/lib/validation/uuid'

/** Databasen prövar att den som sparar är superadmin och att personen får svara i just det här bolaget. */
export async function saveAnswerAlarmRecipientAction(companyId: string, form: FormData) {
  if (!isUuid(companyId)) throw Error('answer_alarm_company_required')
  await requirePlatformAdminActionAccess()
  const path = '/admin/platform/go-live/' + companyId
  let outcome = 'svarslarm-oklart'
  try {
    const picked = form.getAll('answer_alarm_person').map(String)
    if (picked.length !== 1) throw Error('answer_alarm_recipient_required')
    outcome = await saveAnswerAlarmRecipient(companyId, picked[0] || null) === 'saved' ? 'svarslarm-sparat' : 'svarslarm-samma'
  } catch {
    // Sidan läser om vem som är vald.
  }
  revalidatePath(path)
  redirect(path + '?beslut=' + outcome + '#svarslarm')
}
