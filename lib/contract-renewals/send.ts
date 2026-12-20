// QB23: sending a renewal or end notice. Only through sendCompanyEmail and only from the
// company's own verified domain (owner decision 2026-12-20, "varje bolag skickar från deras
// verifierade domän och mejl"):
// - before sending, the company's sender must be its verified domain; otherwise nothing is sent
//   and the notice is held (the platform fallback is never used for these notices);
// - sendCompanyEmail's held result ({ ok:false, held:true, error:'verified_sender_required',
//   senderMode:'verified_sender_required', log }, lib/email/verifiedSenderHold.ts) is mapped
//   to held as well, so a sender that loses its verification between the check and the send
//   is still never treated as sent.
// The idempotency key is one per contract, kind and term end, so a retry (the runner's next
// run, a staff send, a crash after queueing) finds the same communication log instead of
// sending twice.
import { getEffectiveSender } from '@/lib/email/companyEmailSettings'
import { getCompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import { CONTRACT_RENEWAL_EMAIL_EVENTS } from '@/lib/email/contractRenewalEmails'
import type { ContractNoticeKind } from './types'

export const NOTICE_EVENT_KEYS: Record<ContractNoticeKind, string> = {
  binding_end_notice: CONTRACT_RENEWAL_EMAIL_EVENTS.renewalInformation,
  term_end_reminder: CONTRACT_RENEWAL_EMAIL_EVENTS.termEndReminder,
  renewal_confirmation: CONTRACT_RENEWAL_EMAIL_EVENTS.renewalConfirmation,
  fixed_term_end_notice: CONTRACT_RENEWAL_EMAIL_EVENTS.endInformation,
}

export function noticeIdempotencyKey(kind: ContractNoticeKind, contractId: string, termEndOn: string): string {
  return kind === 'fixed_term_end_notice'
    ? `contract-end-notice:${contractId}:${termEndOn}`
    : `contract-renewal:${kind}:${contractId}:${termEndOn}`
}

export type NoticeSendOutcome =
  | { outcome: 'sent'; logId: string; senderMode: string }
  | { outcome: 'held' }
  | { outcome: 'skipped' }
  | { outcome: 'failed'; error: string }

type SendResult = {
  ok?: boolean
  held?: boolean
  skipped?: boolean
  error?: string
  senderMode?: string
  log?: { id?: string | null } | null
}

/** Maps sendCompanyEmail's result. Only a queued or already sent log counts as sent. */
export function mapNoticeSendResult(result: SendResult): NoticeSendOutcome {
  if (result.held === true || result.error === 'verified_sender_required' || result.senderMode === 'verified_sender_required') {
    return { outcome: 'held' }
  }
  if (result.ok === true && typeof result.log?.id === 'string' && result.log.id) {
    return { outcome: 'sent', logId: result.log.id, senderMode: result.senderMode ?? 'unknown' }
  }
  if (result.skipped === true) return { outcome: 'skipped' }
  return { outcome: 'failed', error: typeof result.error === 'string' && result.error ? result.error : 'email_send_failed' }
}

/** True only when the company sends from its own verified domain right now. */
export async function companySenderVerified(companyId: string): Promise<boolean> {
  try {
    const sender = await getEffectiveSender(companyId, { legalOrCritical: true, requireSendReady: true })
    return sender.mode === 'verified_domain'
  } catch {
    return false
  }
}

export async function loadNoticeTemplate(companyId: string, kind: ContractNoticeKind) {
  const key = NOTICE_EVENT_KEYS[kind]
  const template = await getCompanyEmailTemplate(companyId, key)
  return template ? { subject: template.subject, body_html: template.body_html, body_text: template.body_text, is_active: template.is_active } : null
}

export async function sendContractNoticeEmail(input: {
  companyId: string
  customerId: string
  contractId: string
  kind: ContractNoticeKind
  termEndOn: string
  to: string
  variables: Record<string, string>
  actorUserId: string | null
  metadata?: Record<string, unknown>
}): Promise<NoticeSendOutcome> {
  if (!await companySenderVerified(input.companyId)) return { outcome: 'held' }
  const eventKey = NOTICE_EVENT_KEYS[input.kind]
  try {
    const result = await sendCompanyEmail({
      companyId: input.companyId,
      customerId: input.customerId,
      eventKey,
      templateKey: eventKey,
      to: input.to,
      variables: input.variables,
      createdBy: input.actorUserId,
      idempotencyKey: noticeIdempotencyKey(input.kind, input.contractId, input.termEndOn),
      legalOrCritical: true,
      metadata: {
        ...(input.metadata ?? {}),
        contract_id: input.contractId,
        contract_notice_kind: input.kind,
        term_end_on: input.termEndOn,
        rule: 'QB23',
      },
    })
    return mapNoticeSendResult(result as SendResult)
  } catch (error) {
    return { outcome: 'failed', error: error instanceof Error && error.message ? error.message : 'email_send_failed' }
  }
}
