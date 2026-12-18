// A-SMTP-FROM (T 24.A r7 s. 16, 30-33): a reply or receipt is sent from the
// mailbox the original was delivered to. Only an address that is a registered,
// active Ediel mailbox of the same company (or the platform-shared mailbox) and
// environment may be used. Ordinary traffic retains its configured fallback.
// A bound response requires exactly one eligible registration.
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

type MailboxRow = {
  company_id: string | null
  email_address: string | null
  is_shared_platform_mailbox?: boolean | null
}

function eligibleMailbox(row: MailboxRow, companyId: string | null | undefined): boolean {
  return Boolean(companyId) && (row.company_id === companyId ||
    (row.company_id === null && row.is_shared_platform_mailbox === true))
}

function normalized(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return trimmed && /^[^\s@<>]+@[^\s@<>]+$/.test(trimmed) ? trimmed : null
}

/** Pure decision over the already tenant-scoped mailbox rows. */
export function chooseEdielSmtpFrom(message: SmtpFromMessage, mailboxes: readonly MailboxRow[], configuredFrom: string): SmtpFromDecision {
  const owned = mailboxes.filter(row => normalized(row.email_address) &&
    eligibleMailbox(row, message.company_id))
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

/**
 * The SMTP account authenticates as one address, and an authenticated relay
 * refuses a MAIL FROM it does not own (550, a permanent rejection). A mailbox
 * address is therefore used as From only when it is the authenticated sender;
 * otherwise the configured sender stays, and production raises smtp_from_fallback.
 */
function relayAllowsMailbox(candidate: string, authenticatedSender: string | null | undefined): boolean {
  const account = normalized(authenticatedSender)
  return !account || normalized(candidate) === account
}

// The relay supplies only a permission decision. The address itself always
// comes from the registered mailbox or configured From, never account data.
function projectSender(decision: SmtpFromDecision, configuredFrom: string, allowed: boolean): SmtpFromDecision {
  return allowed || decision.source === 'configured_default'
    ? { from: decision.from, source: decision.source }
    : { from: configuredFrom, source: 'configured_default' }
}

export function restrictSmtpFromToAuthenticatedSender(decision: SmtpFromDecision, configuredFrom: string, authenticatedSender: string | null | undefined): SmtpFromDecision {
  return projectSender(decision, configuredFrom, relayAllowsMailbox(decision.from, authenticatedSender))
}

// Mirror gridex_ediel_transport.dsn_sending_mailbox_v1. Count registrations,
// not distinct addresses: two active rows make the sending mailbox ambiguous.
export async function resolveBoundAckSmtpFrom(
  message: SmtpFromMessage,
  original: string,
  authenticatedSender?: string | null,
): Promise<SmtpFromDecision> {
  const scopeError = 'ediel_original_mailbox_smtp_custody_required'
  if (!message.company_id || (message.environment !== 'test' && message.environment !== 'production')
    || normalized(authenticatedSender) !== original) throw new Error(scopeError)
  const { data, error } = await supabaseService.from('ediel_mailboxes')
    .select('company_id,email_address,is_shared_platform_mailbox')
    .eq('environment', message.environment)
    .eq('is_active', true)
    .ilike('email_address', original.replace(/([\\%_])/g, '\\$1'))
    .limit(2)
    .or(`company_id.eq.${message.company_id},and(company_id.is.null,is_shared_platform_mailbox.eq.true)`)
  const row = data?.[0]
  if (error || data?.length !== 1 || !row || row.email_address?.toLowerCase() !== original
    || !eligibleMailbox(row, message.company_id)) {
    throw new Error(scopeError)
  }
  return { from: original, source: 'message_mailbox' }
}

export async function resolveEdielSmtpFrom(message: SmtpFromMessage, configuredFrom: string, authenticatedSender?: string | null): Promise<SmtpFromDecision> {
  if (!message.company_id || (message.environment !== 'test' && message.environment !== 'production')) {
    return { from: configuredFrom, source: 'configured_default' }
  }
  const { data, error } = await supabaseService.from('ediel_mailboxes')
    .select('company_id,email_address,is_shared_platform_mailbox')
    .eq('environment', message.environment)
    .eq('is_active', true)
    .or(`company_id.eq.${message.company_id},and(company_id.is.null,is_shared_platform_mailbox.eq.true)`)
  if (error) throw error
  return restrictSmtpFromToAuthenticatedSender(chooseEdielSmtpFrom(message, (data ?? []) as MailboxRow[], configuredFrom), configuredFrom, authenticatedSender)
}

/**
 * Coordinator decision 2026-12-08: the configured fallback stays, but a
 * production send that uses it raises a drift alarm for the company.
 * The alarm write never blocks the send; its failure is logged.
 */
export async function raiseSmtpFromFallbackAlarm(message: SmtpFromMessage & { id?: string | null }, decision: SmtpFromDecision, now: Date = new Date()): Promise<boolean> {
  if (decision.source !== 'configured_default' || message.environment !== 'production' || !message.company_id) return false
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_raise_ediel_drift_alarm_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { error } = await call('gridex_raise_ediel_drift_alarm_v1', {
    p_company_id: message.company_id, p_environment: 'production', p_alarm_kind: 'smtp_from_fallback', p_alarm_key: 'smtp-from',
    p_severity: 'warning', p_summary: 'Ediel-sändning använde den globala avsändaren eftersom ingen registrerad brevlåda matchade.',
    p_details: { messageId: message.id ?? null, senderEmailPresent: Boolean(message.sender_email) }, p_raised_at: now.toISOString(),
  })
  if (error) {
    console.warn('[ediel-transport] smtp_from_fallback-larmet kunde inte sparas', error)
    return false
  }
  return true
}
