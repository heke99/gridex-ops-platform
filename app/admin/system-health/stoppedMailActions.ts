'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { changeStoppedMail, type StoppedMailAnswer } from '@/lib/email/stoppedMail'

export type StoppedMailResult = { ok: boolean; message: string }
const answers: Record<StoppedMailAnswer, StoppedMailResult> = {
  cancelled: { ok: true, message: 'Mejlet är avbrutet och skickas inte. Skapa ett nytt mejl från kunden eller ärendet.' },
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
  if (action !== 'cancel' && action !== 'retry') return answers.refused
  const answer = await changeStoppedMail(action, companyId, channel, id)
  revalidatePath('/admin/system-health')
  return answers[answer]
}
