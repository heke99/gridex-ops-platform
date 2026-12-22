// Kvittot på en ånger per e-post (lag 2005:59 2 kap. 10 a §: utan dröjsmål, med
// innehållet och tidpunkten). Mejlet går bara från bolagets verifierade
// avsändare. Saknas den väntar mejlet (holdTenantEmail) och personalen får en
// uppgift att skicka kvittot per post; det försvinner aldrig.
import { scopedSelect } from '@/lib/customer-legal/db'
import {
  formatStockholmTime,
  PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE,
  type PortalWithdrawalContract,
  type PortalWithdrawalReceipt,
  type ReceiptEmailState,
} from '@/lib/customer-legal/portalWithdrawal'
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
import { tenantDb } from '@/lib/supabase/tenantDb'
import { getTenantEmailBranding, renderTenantEmailLayout } from '@/lib/tenant/emailBranding'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type WithdrawalChannel = 'portal' | 'signing_page' | 'staff'
const SOURCE: Record<WithdrawalChannel, string> = { portal: 'customer_portal_withdrawal', signing_page: 'customer_signing_page_withdrawal', staff: 'customer_staff_withdrawal' }
/** held: waits for the company's verified sender; staff also have a task to send it by post. */
export type WithdrawalReceiptEmailState = ReceiptEmailState | 'held'

type ReceiptEmailInput = {
  companyId: string
  contract: PortalWithdrawalContract
  customerName: string | null
  to: string | null
  receipt: Pick<PortalWithdrawalReceipt, 'reference' | 'receivedAt' | 'receivedOn' | 'lastWithdrawalDay' | 'withinDeadline'>
  caseId: string | null
  actorUserId: string | null
  channel: WithdrawalChannel
}

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function errorText(error: unknown): string {
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : null
  return typeof message === 'string' && message ? message : 'Kvittot kunde inte köas.'
}

/** What the customer is told about the period; never that the right has ended when staff assess it. */
export function withdrawalReceiptOutcomeText(receipt: Pick<PortalWithdrawalReceipt, 'withinDeadline' | 'lastWithdrawalDay' | 'receivedOn'>): string {
  if (receipt.withinDeadline === true) return `Meddelandet kom in inom ångerfristen, som gäller till och med ${receipt.lastWithdrawalDay}.`
  if (receipt.lastWithdrawalDay && receipt.receivedOn > receipt.lastWithdrawalDay) {
    return `Meddelandet kom in efter den ordinarie ångerfristen, som gällde till och med ${receipt.lastWithdrawalDay}. `
      + 'Har du inte fått fullständig information om ångerrätten kan du ha rätt att ångra avtalet även senare. Vi går igenom ditt meddelande och kontaktar dig om vad som gäller.'
  }
  return 'Vi går igenom ditt meddelande och kontaktar dig om vad som gäller.'
}

function content(input: ReceiptEmailInput, address: string | null) {
  const { receipt, contract, customerName } = input
  const signedOn = contract.signed_at ? stockholmDateForInstant(contract.signed_at) : null
  const facts: Array<[string, string]> = [
    ['Ditt meddelande', 'Jag vill ångra avtalet.'],
    ['Mottaget', receipt.receivedAt ? `${formatStockholmTime(receipt.receivedAt)} (svensk tid)` : receipt.receivedOn],
    ['Kvittonummer', receipt.reference],
    ['Namn', customerName ?? '–'],
    ['Avtal', contract.contract_name?.trim() || 'Elavtal'],
    ...(address ? [['Anläggning', address] as [string, string]] : []),
    ...(signedOn ? [['Tecknat', signedOn] as [string, string]] : []),
  ]
  const subject = `Kvitto: vi har tagit emot att du ångrar avtalet (${receipt.reference})`
  const intro = `Hej${customerName ? ` ${customerName}` : ''}, vi har tagit emot ditt meddelande om att du ångrar avtalet.`
  const outcome = withdrawalReceiptOutcomeText(receipt)
  const closing = 'Spara det här mejlet. Det är ditt kvitto på att vi har tagit emot meddelandet.'
  const body = `<table style="border-collapse:collapse;margin:0 0 16px;">${facts.map(([label, value]) =>
    `<tr><td style="padding:4px 16px 4px 0;color:#64748b;">${escapeHtml(label)}</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(value)}</td></tr>`).join('')}</table>`
    + `<p>${escapeHtml(outcome)}</p><p>${escapeHtml(closing)}</p>`
  return { subject, intro, body, text: [intro, '', ...facts.map(([label, value]) => `${label}: ${value}`), '', outcome, '', closing].join('\n') }
}

/** The facility only in the signed-in portal's receipt: a link must never reveal an address. */
async function facilityText(input: ReceiptEmailInput): Promise<string | null> {
  const siteId = input.contract.site_id ?? input.contract.customer_site_id
  if (input.channel !== 'portal' || !siteId) return null
  const { data, error } = await scopedSelect(input.companyId, 'customer_sites', 'street,postal_code,city,site_name,facility_id')
    .eq('id', siteId).eq('customer_id', input.contract.customer_id).maybeSingle()
  if (error || !data) return null
  const site = data as unknown as Record<'street' | 'postal_code' | 'city' | 'site_name' | 'facility_id', string | null>
  return [site.street, site.postal_code, site.city].filter(Boolean).join(', ') || site.site_name || site.facility_id || null
}

const EVENT_TEXT = {
  queued: 'Kvittot på ångern köades till kundens e-post.',
  held: 'Kvittot på ångern väntar: bolagets avsändardomän är inte verifierad. Skicka kvittot per post enligt uppgiften.',
  no_email: 'Kunden saknar e-postadress. Kvittot visades bara på sidan.',
  failed: 'Kvittot på ångern kunde inte köas. Kunden ser kvittot på sidan; skicka det igen.',
} as const

/** Staff registered the message, so the customer has not seen the receipt on a page. */
const STAFF_EVENT_TEXT: Partial<Record<keyof typeof EVENT_TEXT, string>> = {
  no_email: 'Kunden saknar e-postadress. Skicka kvittot på ångern per post.',
  failed: 'Kvittot på ångern kunde inte köas. Skicka kvittot till kunden på annat sätt.',
}

async function recordEvent(input: ReceiptEmailInput, state: keyof typeof EVENT_TEXT, error?: string) {
  if (!input.caseId) return
  try {
    const { error: insertError } = await (tenantDb(input.companyId).from('customer_case_events').insert({
      customer_case_id: input.caseId, customer_id: input.contract.customer_id, event_type: 'portal_withdrawal_receipt_email',
      event_status: state === 'queued' ? 'success' : 'warning', message: input.channel === 'staff' && STAFF_EVENT_TEXT[state] ? STAFF_EVENT_TEXT[state] : EVENT_TEXT[state],
      payload: { receiptReference: input.receipt.reference, state, channel: input.channel, error: error ?? null }, created_by: input.actorUserId,
    }) as unknown as PromiseLike<{ error: unknown }>)
    if (insertError) console.warn('[withdrawal] receipt e-mail event not recorded', errorText(insertError))
  } catch (eventError) {
    console.warn('[withdrawal] receipt e-mail event not recorded', errorText(eventError))
  }
}

/**
 * Queues or holds the receipt once per receipt number. It never throws: the
 * withdrawal is stored whatever happens to the e-mail.
 */
export async function queueWithdrawalReceiptEmail(input: ReceiptEmailInput): Promise<WithdrawalReceiptEmailState> {
  const { companyId, contract, receipt } = input
  const to = input.to?.trim().toLowerCase() || null
  if (!to) {
    await recordEvent(input, 'no_email')
    return 'no_email'
  }
  const idempotencyKey = `portal-withdrawal-receipt:${receipt.reference}`
  const metadata = {
    source: SOURCE[input.channel],
    receipt_reference: receipt.reference, customer_case_id: input.caseId, contract_id: contract.id, idempotency_key: idempotencyKey,
  }
  const common = {
    companyId, customerId: contract.customer_id, contractId: contract.id, eventKey: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE,
    templateKey: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, recipientEmail: to, provider: 'resend', createdBy: input.actorUserId, idempotencyKey,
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
    const [branding, address] = await Promise.all([getTenantEmailBranding(companyId), facilityText(input)])
    const mail = content(input, address)
    const html = renderTenantEmailLayout({ branding, title: mail.subject, intro: mail.intro, body: mail.body })
    const write = (values: Parameters<typeof createCommunicationLog>[0]) => existing ? replaceCommunicationLog(existing.id, values) : createCommunicationLog(values)
    const outbox = {
      companyId, customerId: contract.customer_id, customerCaseId: input.caseId, emailType: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, to,
      subject: mail.subject, html, text: mail.text,
    }
    if (!sender) {
      log = await write({ ...common, subject: mail.subject, senderMode: VERIFIED_SENDER_REQUIRED, status: 'blocked', errorMessage: VERIFIED_SENDER_HELD_MESSAGE,
        metadata: { ...metadata, blocked_reason: VERIFIED_SENDER_REQUIRED } })
      const held = await holdTenantEmail({ ...outbox, communicationLogId: log.id })
      await ensureVerifiedSenderOperatorTasks({
        companyId, communicationLogId: log.id, outboxId: held.id, customerId: contract.customer_id,
        eventKey: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, templateKey: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, legalOrCritical: true,
      })
      await recordEvent(input, 'held')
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
    await recordEvent(input, 'queued')
    return 'queued'
  } catch (error) {
    const message = errorText(error)
    // A parallel press created the same log first: that press queues the mail.
    if (!log && /duplicate key|communication_logs_company_idempotency_key_uidx/.test(message)) return 'queued'
    try {
      if (log) await markCommunicationFailed(log.id, message)
      else if (!await findCommunicationLogByIdempotencyKey(companyId, idempotencyKey)) {
        await createCommunicationLog({ ...common, status: 'failed', errorMessage: message, metadata })
      }
    } catch (logError) {
      console.warn('[withdrawal] receipt e-mail failure not logged', errorText(logError))
    }
    await recordEvent(input, 'failed', message)
    return 'failed'
  }
}
