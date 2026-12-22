// r4456 TR.12, TR.15: a certificate directory that does not answer is a temporary fault. The message waits in the
// queue and is tried again. The database keeps the row out of the queue until not_before, as for the SMTP throttle.
import { edielSmtpCounterparty, type SmtpThrottleMessage } from '@/lib/ediel/transport/smtpThrottle'
import { supabaseService } from '@/lib/supabase/service'

export const DIRECTORY_UNAVAILABLE = 'receiver_certificate_directory_unavailable'
/** The directory itself is asked at most once an hour per address; a try in between reuses that answer. */
const RETRY_MINUTES = 15

/** False when the wait could not be saved. The row is then blocked as before, never retried at once. */
export async function waitForCertificateDirectory(message: SmtpThrottleMessage, outboxId: string, now = new Date()): Promise<boolean> {
  const counterparty = edielSmtpCounterparty(message)
  if (!message.company_id || !message.environment || !counterparty) return false
  const { error } = await supabaseService.from('ediel_smtp_throttle_waits').upsert({
    outbox_id: outboxId, company_id: message.company_id, environment: message.environment, counterparty,
    not_before: new Date(now.getTime() + RETRY_MINUTES * 60_000).toISOString(),
  }, { onConflict: 'outbox_id' })
  if (error) console.error('[ediel-outbox] directory wait not saved', { outboxId })
  return !error
}
