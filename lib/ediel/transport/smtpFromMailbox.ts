// A-SMTP-FROM (T 24.A r7 s. 16, 30-33): a reply or receipt is sent from the
// mailbox the original was delivered to. Only an address that is a registered,
// active Ediel mailbox of the same company (or the platform-shared mailbox) and
// environment may be used; anything else falls back to the configured sender.
import { supabaseService } from '@/lib/supabase/service'

export type SmtpFromMessage = {
  company_id?: string | null
  environment: string | null
  sender_email?: string | null
}

export type SmtpFromDecision = {
  from: string
  source: 'message_mailbox' | 'company_mailbox' | 'shared_mailbox' | 'configured_default'
}

type MailboxRow = { company_id: string | null; email_address: string | null }

function normalized(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return trimmed && /^[^\s@<>]+@[^\s@<>]+$/.test(trimmed) ? trimmed : null
}

/** Pure decision over the already tenant-scoped mailbox rows. */
export function chooseEdielSmtpFrom(message: SmtpFromMessage, mailboxes: readonly MailboxRow[], configuredFrom: string): SmtpFromDecision {
  const owned = mailboxes.filter(row => normalized(row.email_address) &&
    (row.company_id === null || (Boolean(message.company_id) && row.company_id === message.company_id)))
  const wanted = normalized(message.sender_email)
  if (wanted) {
    const hit = owned.find(row => normalized(row.email_address) === wanted)
    if (hit) return { from: normalized(hit.email_address)!, source: 'message_mailbox' }
  }
  const company = [...new Set(owned.filter(row => row.company_id !== null).map(row => normalized(row.email_address)!))]
  if (company.length === 1) return { from: company[0], source: 'company_mailbox' }
  const shared = [...new Set(owned.filter(row => row.company_id === null).map(row => normalized(row.email_address)!))]
  if (company.length === 0 && shared.length === 1) return { from: shared[0], source: 'shared_mailbox' }
  return { from: configuredFrom, source: 'configured_default' }
}

export async function resolveEdielSmtpFrom(message: SmtpFromMessage, configuredFrom: string): Promise<SmtpFromDecision> {
  if (!message.company_id || (message.environment !== 'test' && message.environment !== 'production')) {
    return { from: configuredFrom, source: 'configured_default' }
  }
  const { data, error } = await supabaseService.from('ediel_mailboxes')
    .select('company_id,email_address')
    .eq('environment', message.environment)
    .eq('is_active', true)
    .or(`company_id.eq.${message.company_id},company_id.is.null`)
  if (error) throw error
  return chooseEdielSmtpFrom(message, (data ?? []) as MailboxRow[], configuredFrom)
}
