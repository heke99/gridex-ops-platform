import { createEdielMessageEvent, getEdielMessageById } from '@/lib/ediel/db'

/**
 * The database refused a received UTILTS message and rolled everything back: no answer and no case.
 * The polling run only lists the error in its own report. Leave one warning on the message, in its
 * own company, so that a person sees it. The caller still fails as before.
 */
export async function noteUtiltsNotSaved(input: { actorUserId: string; edielMessageId: string; error: unknown; retried?: boolean }): Promise<void> {
  const text = input.error instanceof Error ? input.error.message : ''
  // Other failures never reached the database write.
  if (!/^(?:utilts_transaction_persistence|e66_[a-z0-9_]+)_failed:/.test(text)) return
  // The durable E66 worker takes a busy row again by itself.
  if (input.retried && /lock timeout|deadlock|could not serialize/i.test(text)) return
  try {
    const message = await getEdielMessageById(input.edielMessageId)
    if (!message?.company_id) return
    await createEdielMessageEvent({
      actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'validated', eventStatus: 'warning',
      message: 'Meddelandet kunde inte sparas i databasen. Inget svar på innehållet är skickat. Kontrollera meddelandet, bevaka kvittensfristen och kör det igen.',
      payload: { reason: 'UTILTS_NOT_SAVED', reviewRequired: true, sideEffectsApplied: false, databaseReason: /:\s*([a-z][a-z0-9_]*)/.exec(text)?.[1] ?? null },
      eventCompanyId: message.company_id, onceKey: 'UTILTS_NOT_SAVED',
    })
  } catch { /* The first error is the one to report. */ }
}
