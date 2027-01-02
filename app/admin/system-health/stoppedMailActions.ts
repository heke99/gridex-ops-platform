'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { changeStoppedMail, type StoppedMailAnswer } from '@/lib/email/stoppedMail'

export type StoppedMailResult = { ok: boolean; message: string }
const answers: Record<StoppedMailAnswer, StoppedMailResult> = {
  cancelled: { ok: true, message: 'Mejlet är avbrutet. Ett tidigare utskick kan ha kommit fram. Kontrollera med mottagaren innan du skapar ett nytt mejl.' },
  queued: { ok: true, message: 'Mejlet ligger i kö. Saknas ägarens godkännande stannar det och väntar på det.' },
  unchanged: { ok: true, message: 'Mejlet är redan hanterat. Inget ändrades.' },
  busy: { ok: false, message: 'Mejlet behandlas just nu. Försök igen om en stund.' },
  refused: { ok: false, message: 'Det går inte för det här mejlet. Det kan ha skickats eller ändrats. Läs in sidan igen.' },
  unknown: { ok: false, message: 'Ändringen kunde inte bekräftas. Läs in sidan igen och se vad som gäller.' },
}

/** Avbryter eller skickar om ett stoppat mejl. Databasen prövar personen och loggar vad som gjordes. */
export async function changeStoppedMailAction(companyId: string, channel: string, id: string, _previous: StoppedMailResult | null, form: FormData): Promise<StoppedMailResult> {
  await requirePlatformAdminActionAccess()
  const action = form.get('action')
  if (action !== 'cancel' && action !== 'retry') return { ok:false, message:adminProblem('GX-MAIL-INVALID', answers.refused.message, 'verify') }
  const answer = await changeStoppedMail(action, companyId, channel, id)
  revalidatePath('/admin/system-health')
  const result = answers[answer]
  return result.ok ? result : {ok:false, message:adminProblem('GX-MAIL-STATUS', result.message, 'verify')}
}
