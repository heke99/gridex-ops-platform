// Mejl till kunden om en ånger: kvittot och beslutet. Mejlet går bara från bolagets verifierade avsändare.
// Saknas den väntar mejlet (holdTenantEmail) och personalen får en uppgift att skicka det per post.
import type { ReceiptEmailState } from '@/lib/customer-legal/portalWithdrawal'
import {
  createCommunicationLog,
  findCommunicationLogByIdempotencyKey,
  markCommunicationFailed,
  replaceCommunicationLog,
  type CommunicationLog,
} from '@/lib/email/communicationLogs'
import { getEffectiveSender } from '@/lib/email/companyEmailSettings'
import { enqueueTenantEmail, holdTenantEmail } from '@/lib/email/emailOutbox'
import { ensureVerifiedSenderOperatorTasks } from '@/lib/email/verifiedSenderHold'
import { isVerifiedSenderRequiredError, VERIFIED_SENDER_HELD_MESSAGE, VERIFIED_SENDER_REQUIRED } from '@/lib/email/verifiedSenderRule'
import { getTenantEmailBranding, renderTenantEmailLayout } from '@/lib/tenant/emailBranding'

/** held: waits for the company's verified sender; staff also have a task to send it by post. */
export type WithdrawalReceiptEmailState = ReceiptEmailState | 'held'
export type WithdrawalEmailOutcome = 'queued' | 'held' | 'no_email' | 'failed'

export function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function withdrawalEmailErrorText(error: unknown): string {
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : null
  return typeof message === 'string' && message ? message : 'Mejlet kunde inte köas.'
}

/** Queues or holds the mail once per idempotency key. Never throws: what the mail is about is already stored. */
export async function queueWithdrawalEmail(input: {
  companyId: string
  customerId: string
  contractId: string
  caseId: string | null
  actorUserId: string | null
  to: string | null
  emailType: string
  idempotencyKey: string
  metadata: Record<string, unknown>
  content: () => Promise<{ subject: string; intro: string; body: string; text: string }>
  recordEvent: (state: WithdrawalEmailOutcome, error?: string) => Promise<void>
}): Promise<WithdrawalEmailOutcome> {
  const { companyId, customerId, contractId, emailType, idempotencyKey, recordEvent } = input
  const to = input.to?.trim().toLowerCase() || null
  if (!to) {
    await recordEvent('no_email')
    return 'no_email'
  }
  const metadata = { ...input.metadata, customer_case_id: input.caseId, contract_id: contractId, idempotency_key: idempotencyKey }
  const common = {
    companyId, customerId, contractId, eventKey: emailType, templateKey: emailType, recipientEmail: to, provider: 'resend', createdBy: input.actorUserId, idempotencyKey,
  }
  let log: CommunicationLog | null = null
  try {
    const existing = await findCommunicationLogByIdempotencyKey(companyId, idempotencyKey)
    if (existing && existing.status !== 'failed') {
      return existing.status === 'blocked' ? 'held' : existing.status === 'cancelled' || existing.status === 'bounced' ? 'failed' : 'queued'
    }
    let sender: Awaited<ReturnType<typeof getEffectiveSender>> | null = null
    try {
      sender = await getEffectiveSender(companyId, { audience: 'customer', legalOrCritical: true, requireSendReady: true })
    } catch (error) {
      if (!isVerifiedSenderRequiredError(error)) throw error
    }
    const [branding, mail] = await Promise.all([getTenantEmailBranding(companyId), input.content()])
    const html = renderTenantEmailLayout({ branding, title: mail.subject, intro: mail.intro, body: mail.body })
    const write = (values: Parameters<typeof createCommunicationLog>[0]) => existing ? replaceCommunicationLog(existing.id, values) : createCommunicationLog(values)
    const outbox = { companyId, customerId, customerCaseId: input.caseId, emailType, to, subject: mail.subject, html, text: mail.text }
    if (!sender) {
      log = await write({ ...common, subject: mail.subject, senderMode: VERIFIED_SENDER_REQUIRED, status: 'blocked', errorMessage: VERIFIED_SENDER_HELD_MESSAGE,
        metadata: { ...metadata, blocked_reason: VERIFIED_SENDER_REQUIRED } })
      const held = await holdTenantEmail({ ...outbox, communicationLogId: log.id })
      await ensureVerifiedSenderOperatorTasks({
        companyId, communicationLogId: log.id, outboxId: held.id, customerId, eventKey: emailType, templateKey: emailType, legalOrCritical: true,
      })
      await recordEvent('held')
      return 'held'
    }
    log = await write({
      ...common, senderEmail: sender.senderEmail, replyToEmail: sender.replyTo ?? branding.supportEmail ?? null, subject: mail.subject,
      senderMode: sender.mode, fromName: sender.fromName ?? null, domainVerifiedAt: sender.domainVerifiedAt ?? null, status: 'queued', metadata,
    })
    await enqueueTenantEmail({
      ...outbox, communicationLogId: log.id, from: sender.from, replyTo: sender.replyTo ?? branding.supportEmail,
      brandingSnapshot: { sender_mode: sender.mode, sender_email: sender.senderEmail, from_name: sender.fromName ?? null, domain_verified_at: sender.domainVerifiedAt ?? null },
    })
    await recordEvent('queued')
    return 'queued'
  } catch (error) {
    const message = withdrawalEmailErrorText(error)
    // A parallel press created the same log first: that press queues the mail.
    if (!log && /duplicate key|communication_logs_company_idempotency_key_uidx/.test(message)) return 'queued'
    try {
      if (log) await markCommunicationFailed(log.id, message)
      else if (!await findCommunicationLogByIdempotencyKey(companyId, idempotencyKey)) {
        await createCommunicationLog({ ...common, status: 'failed', errorMessage: message, metadata })
      }
    } catch (logError) {
      console.warn('[withdrawal] e-mail failure not logged', withdrawalEmailErrorText(logError))
    }
    await recordEvent('failed', message)
    return 'failed'
  }
}
