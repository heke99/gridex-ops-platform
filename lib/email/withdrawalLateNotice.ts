// Sen ånger i kundportalen (ägarbeslut 2026-12-19, samlad åtgärdsplan 8.1
// "Svar 2v"): ett försök att ångra efter de 14 dagarna nekas, och kunden får ett
// mejl om att ångerfristen har gått ut och att kontakta bolagets kundtjänst.
// Mejlet är bolagets egen mall (company_email_templates, nyckel
// withdrawal.portal_late_notice, standardtext i DEFAULT_EMAIL_TEMPLATES) med
// bolagets egna kontaktuppgifter. Det köas via sendCompanyEmail: bolagets
// juridiska avsändare, bolagets utskicksregel, kundens kommunikationslogg och
// en stabil idempotensnyckel per avtal och försöksdag.
//
// Saknar bolaget kundtjänstuppgifter används bolagets allmänna kontakt
// (companyEmailContext: support-, svars- och huvudadress, telefon, webbplats).
// Finns varken e-post eller telefon skickas inget; loggen får skälet så att
// personalen ser det, och portalen säger bara åt kunden att kontakta bolaget.
import {
  createCommunicationLog,
  findCommunicationLogByIdempotencyKey,
  replaceCommunicationLog,
  type CommunicationLog,
} from '@/lib/email/communicationLogs'
import { formatEmailStockholmDateTime } from '@/lib/email/emailDateTime'
import { defaultEmailIdempotencyKey, sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import { scopedSelect } from '@/lib/customer-legal/db'

export const WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY = 'withdrawal.portal_late_notice'
export const WITHDRAWAL_LATE_NOTICE_CONTACT_MISSING = 'company_customer_service_contact_missing'
const LOG_SOURCE = 'customer_portal_withdrawal_late_notice'

/**
 * sent: queued or delivered. failed: could not be queued, bounced or turned
 * off by the company's rule. blocked: the company has no contact to give.
 * no_email: the customer has no e-mail address.
 */
export type WithdrawalLateNoticeState = 'sent' | 'failed' | 'blocked' | 'no_email'

export type WithdrawalLateNoticeContract = {
  id: string
  customer_id: string
  contract_name?: string | null
  contract_number?: string | null
  signed_at?: string | null
}

export type WithdrawalLateNoticeCustomer = {
  email?: string | null
  customer_number?: string | null
  first_name?: string | null
}

export type CustomerServiceContact = {
  companyName: string
  email: string | null
  phone: string | null
  url: string | null
  portalUrl: string | null
}

/** The customer-facing contact line: every channel the company has. */
export function customerServiceContactText(contact: Pick<CustomerServiceContact, 'email' | 'phone' | 'url'>): string {
  return [
    contact.email ? `e-post ${contact.email}` : null,
    contact.phone ? `telefon ${contact.phone}` : null,
    contact.url ? `webbplats ${contact.url}` : null,
  ].filter(Boolean).join(', ')
}

/** The caller's part of the idempotency key: one notice per contract and Swedish attempt day. */
export function withdrawalLateNoticeKey(contractId: string, attemptDay: string): string {
  return `portal_withdrawal_late:${contractId}:${attemptDay}`
}

function fullKey(companyId: string, customerId: string, contractId: string, attemptDay: string): string {
  return defaultEmailIdempotencyKey({
    companyId, customerId, eventKey: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, templateKey: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY,
    to: '', idempotencyKey: withdrawalLateNoticeKey(contractId, attemptDay),
  })
}

function stateOf(log: Pick<CommunicationLog, 'status' | 'metadata'> | null): WithdrawalLateNoticeState | null {
  if (!log) return null
  if (log.status === 'queued' || log.status === 'sent' || log.status === 'delivered') return 'sent'
  if (log.metadata?.blocked_reason === WITHDRAWAL_LATE_NOTICE_CONTACT_MISSING) return 'blocked'
  return 'failed'
}

/**
 * The company's current customer-service contact, with its general contact as
 * the fallback. Not the contract's locked snapshot: the customer is told where
 * to turn today, not where to turn on the signing day.
 */
export async function readCustomerServiceContact(companyId: string): Promise<CustomerServiceContact> {
  // Loaded on use: the website communication module pulls in the whole intake chain.
  const { companyEmailContext } = await import('@/lib/website/customerApplicationCommunication')
  const company = await companyEmailContext(companyId)
  return {
    companyName: company.name,
    email: company.supportEmail ?? company.replyTo ?? company.adminEmail ?? null,
    phone: company.phone,
    url: company.website,
    portalUrl: company.portalUrl,
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') return (error as { message: string }).message
  return String(error)
}

/**
 * Queues the late-withdrawal notice to the contract's own customer, in the
 * contract's company. It never throws: the refusal stands whatever happens to
 * the e-mail, and the state says what the portal may tell the customer.
 */
export async function queueWithdrawalLateNotice(input: {
  companyId: string
  contract: WithdrawalLateNoticeContract
  customer: WithdrawalLateNoticeCustomer | null
  customerName: string | null
  lastWithdrawalDay: string
  attemptDay: string
  actorUserId: string
}): Promise<WithdrawalLateNoticeState> {
  const { companyId, contract } = input
  const to = input.customer?.email?.trim().toLowerCase() || null
  if (!to) return 'no_email'
  const idempotencyKey = withdrawalLateNoticeKey(contract.id, input.attemptDay)
  const metadata = {
    source: LOG_SOURCE, contract_id: contract.id, attempt_day: input.attemptDay, last_withdrawal_day: input.lastWithdrawalDay,
  }
  try {
    const contact = await readCustomerServiceContact(companyId)
    const contactText = customerServiceContactText(contact)
    if (!contact.email && !contact.phone) {
      // Nothing to tell the customer where to turn: block with a staff-visible reason.
      const key = fullKey(companyId, contract.customer_id, contract.id, input.attemptDay)
      const existing = await findCommunicationLogByIdempotencyKey(companyId, key)
      if (existing && existing.status !== 'failed') return stateOf(existing) ?? 'failed'
      const blocked = {
        companyId, customerId: contract.customer_id, contractId: contract.id, eventKey: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY,
        templateKey: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, recipientEmail: to, status: 'failed' as const, provider: 'resend',
        createdBy: input.actorUserId, idempotencyKey: key,
        errorMessage: 'Bolaget saknar kontaktuppgifter till kundtjänst (e-post eller telefon). Kunden fick inget mejl om att ångerfristen har gått ut. Lägg in kundtjänstens uppgifter på bolagskortet och kontakta kunden.',
        metadata: { ...metadata, blocked_reason: WITHDRAWAL_LATE_NOTICE_CONTACT_MISSING, idempotency_key: key },
      }
      if (existing) await replaceCommunicationLog(existing.id, blocked)
      else await createCommunicationLog(blocked)
      return 'blocked'
    }
    const result = await sendCompanyEmail({
      companyId,
      customerId: contract.customer_id,
      eventKey: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY,
      templateKey: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY,
      to,
      legalOrCritical: true,
      createdBy: input.actorUserId,
      idempotencyKey,
      variables: {
        customer_name: input.customerName ?? '',
        first_name: input.customer?.first_name ?? '',
        customer_number: input.customer?.customer_number ?? '',
        company_name: contact.companyName,
        contract_name: contract.contract_name?.trim() || 'Elavtal',
        contract_number: contract.contract_number ?? '',
        signed_at: formatEmailStockholmDateTime(contract.signed_at) || '–',
        cancellation_deadline: input.lastWithdrawalDay,
        support_email: contact.email ?? '',
        support_phone: contact.phone ?? '',
        support_url: contact.url ?? '',
        customer_service_contact: contactText,
        portal_url: contact.portalUrl ?? '',
      },
      metadata,
    })
    return stateOf(result.log as CommunicationLog) ?? (result.ok ? 'sent' : 'failed')
  } catch (error) {
    const message = errorText(error)
    // A parallel press created the same log first; that press sends the mail.
    if (/duplicate key|communication_logs_company_idempotency_key_uidx/.test(message)) {
      const key = fullKey(companyId, contract.customer_id, contract.id, input.attemptDay)
      return stateOf(await findCommunicationLogByIdempotencyKey(companyId, key).catch(() => null)) ?? 'sent'
    }
    console.warn('[portal-withdrawal] late notice not queued', message)
    return 'failed'
  }
}

/**
 * What the portal may say about the notice for a late attempt: only a log of
 * one of the signed-in customer's own customers, for this contract and day.
 */
export async function readWithdrawalLateNotice(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  attemptDay: string
}): Promise<{ state: WithdrawalLateNoticeState; lastWithdrawalDay: string | null } | null> {
  if (!input.companyId || input.customerIds.length === 0) return null
  const { data, error } = await scopedSelect(input.companyId, 'communication_logs', 'customer_id,contract_id,status,metadata')
    .eq('template_key', WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY).eq('contract_id', input.contractId)
    .eq('metadata->>attempt_day', input.attemptDay).in('customer_id', [...input.customerIds]).limit(1)
  if (error) return null
  const row = ((data ?? []) as unknown as Array<{ customer_id: string; contract_id: string | null; status: CommunicationLog['status']; metadata: Record<string, unknown> | null }>)[0]
  if (!row || !input.customerIds.includes(row.customer_id) || row.contract_id !== input.contractId) return null
  const state = stateOf(row)
  if (!state) return null
  const lastDay = row.metadata?.last_withdrawal_day
  return { state, lastWithdrawalDay: typeof lastDay === 'string' ? lastDay : null }
}
