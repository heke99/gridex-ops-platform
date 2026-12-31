import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { getEffectiveSender } from './companyEmailSettings'
import {
  type CommunicationLog,
  communicationLogValues,
  findCommunicationLogByIdempotencyKey,
} from './communicationLogs'
import { getCompanyEmailTemplate } from './emailTemplates'
import { prepareTenantEmail, reconcileSentEmailLog } from './emailOutbox'
import { renderEmailTemplate, type EmailTemplateVariables } from './templateRenderer'
import type { EmailAttachment } from './providers/types'

type SendCompanyEmailInput = {
  companyId: string
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  eventKey?: string | null
  templateKey: string
  to: string
  variables?: EmailTemplateVariables
  createdBy?: string | null
  idempotencyKey?: string | null
  legalOrCritical?: boolean
  metadata?: Record<string, unknown>
  delayMinutes?: number
  attachments?: EmailAttachment[]
}

function cleanError(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return 'Utskicket kunde inte skickas. Kontrollera e-postinställningarna och försök igen.'
}

function defaultEmailIdempotencyKey(input: SendCompanyEmailInput) {
  const subject = input.customerId ?? input.to.toLowerCase()
  return [input.companyId, input.eventKey ?? 'manual_email', input.templateKey, subject, input.idempotencyKey ?? 'default']
    .map((part) => String(part).replace(/[:\s]+/g, '_'))
    .join(':')
}

function metadataString(metadata: Record<string, unknown> | undefined, key: string) {
  const value = metadata?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function communicationTraceFields(input: SendCompanyEmailInput) {
  return {
    customerNumber: metadataString(input.metadata, 'customer_number'),
    externalCustomerId: metadataString(input.metadata, 'external_customer_id'),
    contractId: metadataString(input.metadata, 'contract_id'),
  }
}

export function isLegalOrCritical(input: Pick<SendCompanyEmailInput, 'legalOrCritical' | 'eventKey' | 'templateKey'>) {
  if (input.legalOrCritical) return true
  return ['contract.confirmation_sent', 'contract.cooling_off_sent', 'switch.started', 'switch.confirmed', 'switch.action_required', 'switch.cancellation_failed', 'switch.current_supplier_information', 'customer.welcome_active', 'supply.assigned_information', 'supply.assigned_quarterly_information', 'contract.end_information']
    .includes(input.eventKey ?? input.templateKey)
}

async function communicationLogOutboxState(companyId: string, logId: string) {
  const { data, error } = await tenantSelect(companyId, 'tenant_email_outbox', 'id,status,provider_message_id,sent_at')
    .eq('communication_log_id', logId)
    .in('status', ['delivery_uncertain', 'queued', 'processing', 'sent'])
    // Uncertain sorts first; one snapshot also covers processing becoming uncertain.
    .order('status', { ascending: true })
    .limit(1)

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }

  return (data?.[0] as { id: string; status: string; provider_message_id: string | null; sent_at: string | null } | undefined) ?? null
}

// A blocked legal notice is an existing intent, not a failed rendering. Its
// active revision must survive a retry of the *other* notice for this signature.
// Keep the uncertain-delivery lookup first. Sorting "blocked" into it would
// hide an older unresolved attempt. The queue RPC also checks under row locks.
async function blockedContractMail(input: SendCompanyEmailInput, log: CommunicationLog) {
  const purpose = log.event_key ?? log.template_key
  if (purpose !== 'contract.confirmation_sent' && purpose !== 'contract.cooling_off_sent') return null
  const revision = log.metadata?.company_email_revision
  const current = typeof revision === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(revision)
  const stop = (error: string) => ({ ok: false as const, log, senderMode: log.sender_mode ?? 'unknown', error })
  if (log.company_id !== input.companyId) return stop('mail_delivery_unverified')
  try {
    const query = tenantSelect(input.companyId, 'tenant_email_outbox',
      'id,communication_log_id,customer_id,email_type,status,blocked_reason,attempts,delivery_review_id,delivery_uncertain_at,provider_message_id,sent_at')
      .eq('communication_log_id', log.id)
    // Legacy logs may lack a revision. A held sibling is then ambiguous.
    // With a valid revision an obsolete sibling cannot veto a later recovery.
    const { data, error } = await (current ? query.eq('id', revision) : query).eq('status', 'blocked_tenant_state').limit(1)
    if (error || !Array.isArray(data)) return stop('mail_delivery_unverified')
    if (!data.length) return null
    const candidate = data[0]
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return stop('mail_delivery_unverified')
    const row = candidate as Record<string, unknown>
    if (!current || row.id !== revision || row.communication_log_id !== log.id || row.status !== 'blocked_tenant_state' ||
        row.customer_id !== log.customer_id || row.email_type !== log.event_key ||
        log.customer_id !== input.customerId || log.event_key !== input.eventKey || log.template_key !== input.templateKey ||
        log.recipient_email !== input.to || log.metadata?.signature_request_id !== input.metadata?.signature_request_id ||
        log.contract_id !== input.metadata?.contract_id) return stop('email_delivery_blocked')
    if (row.provider_message_id !== null || row.sent_at !== null || row.delivery_uncertain_at !== null ||
        row.delivery_review_id !== null || row.attempts !== 0) {
      return stop('email_delivery_uncertain_requires_reconciliation')
    }
    return stop(row.blocked_reason === 'first_mail_owner_consent_required'
      ? 'first_mail_owner_consent_required' : 'email_delivery_blocked')
  } catch {
    return stop('mail_delivery_unverified')
  }
}

export async function isEventRuleEnabled(companyId: string, eventKey: string | null | undefined, templateKey: string) {
  if (!eventKey || eventKey === 'test_email') return true

  const { data, error } = await supabaseService
    .from('email_event_rules')
    .select('enabled')
    .eq('company_id', companyId)
    .eq('event_key', eventKey)
    .eq('template_key', templateKey)
    .order('updated_at', { ascending: false })
    .limit(1)

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return true
    throw error
  }

  const row = Array.isArray(data) ? data[0] : data
  return row ? row.enabled === true : true
}

export async function sendCompanyEmail(input: SendCompanyEmailInput) {
  const legalOrCritical = isLegalOrCritical(input)
  const traceFields = communicationTraceFields(input)
  const idempotencyKey = defaultEmailIdempotencyKey(input)
  let existingLog = await findCommunicationLogByIdempotencyKey(input.companyId, idempotencyKey)

  const outbox = existingLog ? await communicationLogOutboxState(input.companyId, existingLog.id) : null
  // Keep the original row/key for reconciliation; a new row could send twice.
  if (existingLog && outbox?.status === 'delivery_uncertain') {
    return {
      ok: false,
      log: existingLog,
      senderMode: existingLog.sender_mode ?? 'unknown',
      error: 'email_delivery_uncertain_requires_reconciliation',
    }
  }

  if (existingLog && outbox?.status === 'sent' && outbox.provider_message_id && outbox.sent_at &&
      (existingLog.provider_message_id === outbox.provider_message_id ||
       (!existingLog.provider_message_id && ['queued', 'failed'].includes(existingLog.status)))) {
    await reconcileSentEmailLog({
      id: outbox.id, company_id: input.companyId, communication_log_id: existingLog.id,
      provider_message_id: outbox.provider_message_id, sent_at: outbox.sent_at,
    })
    existingLog = await findCommunicationLogByIdempotencyKey(input.companyId, idempotencyKey) ?? existingLog
  }

  if (existingLog && ['sent', 'delivered'].includes(existingLog.status)) {
    return { ok: true, duplicate: true, log: existingLog, senderMode: existingLog.sender_mode ?? 'unknown' }
  }

  if (existingLog && (existingLog.provider_message_id || existingLog.sent_at || existingLog.delivered_at ||
      existingLog.bounced_at || existingLog.complained_at || ['bounced', 'complained'].includes(existingLog.status))) {
    return {
      ok: false, log: existingLog, senderMode: existingLog.sender_mode ?? 'unknown',
      error: existingLog.error_message ?? 'Det finns ett leveransbesked för utskicket. Se kommunikationsloggen.',
    }
  }

  if (existingLog && (!outbox || existingLog.metadata?.company_email_revision !== outbox.id)) {
    const blocked = await blockedContractMail(input, existingLog)
    if (blocked) return blocked
  }
  if (existingLog && outbox) {
    return { ok: true, duplicate: true, log: existingLog, senderMode: existingLog.sender_mode ?? 'unknown' }
  }

  const logId = existingLog?.id ?? randomUUID()
  type LogInput = Parameters<typeof communicationLogValues>[0]
  const writeLog = async (payload: LogInput, mail: ReturnType<typeof prepareTenantEmail> | null = null) => {
    const { data, error } = await supabaseService.rpc('gridex_queue_company_email_v1', {
      p_company_id: input.companyId,
      p_log: {
        ...communicationLogValues(payload), id: logId,
        expected_revision: existingLog?.metadata?.company_email_revision ?? null,
        expected_failed_at: existingLog?.failed_at ?? null,
      },
      p_outbox: mail,
      p_expected_status: existingLog?.status ?? null,
    })
    if (data && !error) return data as CommunicationLog
    // A concurrent caller may have won, or the transaction's reply may
    // have been lost. The committed log and outbox have the same revision.
    const saved = await findCommunicationLogByIdempotencyKey(input.companyId, idempotencyKey)
    if (saved && (!error || (mail && saved.id === logId && saved.metadata?.company_email_revision === mail.id))) return saved
    throw error ?? new Error('Utskicket har ändrats. Kontrollera kommunikationsloggen.')
  }

  let sender: Awaited<ReturnType<typeof getEffectiveSender>>
  try {
    sender = await getEffectiveSender(input.companyId, { legalOrCritical, requireSendReady: true })
  } catch (error) {
    const message = cleanError(error)
    const log = await writeLog({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      siteId: input.siteId ?? null,
      meteringPointId: input.meteringPointId ?? null,
      eventKey: input.eventKey ?? null,
      templateKey: input.templateKey,
      recipientEmail: input.to,
      senderEmail: null,
      replyToEmail: null,
      subject: null,
      senderMode: 'missing_sender',
      status: 'failed',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: message,
      idempotencyKey,
      metadata: { ...(input.metadata ?? {}), blocked_reason: 'missing_or_blocked_sender' },
    })
    return await blockedContractMail(input, log) ?? { ok: false, log, senderMode: 'missing_sender', error: message }
  }

  const allowed = await isEventRuleEnabled(input.companyId, input.eventKey, input.templateKey)
  if (!allowed) {
    const log = await writeLog({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      siteId: input.siteId ?? null,
      meteringPointId: input.meteringPointId ?? null,
      eventKey: input.eventKey ?? null,
      templateKey: input.templateKey,
      recipientEmail: input.to,
      senderEmail: sender.senderEmail,
      replyToEmail: sender.replyTo ?? null,
      subject: null,
      senderMode: sender.mode,
      fromName: sender.fromName ?? null,
      domainVerifiedAt: sender.domainVerifiedAt ?? null,
      status: 'cancelled',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: 'Automatiskt utskick är avstängt.',
      idempotencyKey,
      metadata: { ...(input.metadata ?? {}), blocked_reason: 'email_event_rule_disabled' },
    })
    return await blockedContractMail(input, log) ?? { ok: false, skipped: true, log, senderMode: sender.mode }
  }

  const template = await getCompanyEmailTemplate(input.companyId, input.templateKey)
  if (!template) {
    const message = `E-postmallen ${input.templateKey} hittades inte eller är inaktiv.`
    const log = await writeLog({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      siteId: input.siteId ?? null,
      meteringPointId: input.meteringPointId ?? null,
      eventKey: input.eventKey ?? null,
      templateKey: input.templateKey,
      recipientEmail: input.to,
      senderEmail: sender.senderEmail,
      replyToEmail: sender.replyTo ?? null,
      subject: null,
      senderMode: sender.mode,
      fromName: sender.fromName ?? null,
      domainVerifiedAt: sender.domainVerifiedAt ?? null,
      status: 'failed',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: message,
      idempotencyKey,
      metadata: { ...(input.metadata ?? {}), blocked_reason: 'missing_or_inactive_template' },
    })
    return await blockedContractMail(input, log) ?? { ok: false, log, senderMode: sender.mode, error: message }
  }

  let rendered: ReturnType<typeof renderEmailTemplate>
  try {
    rendered = renderEmailTemplate(template, input.variables ?? {}, { eventKey: input.eventKey })
  } catch (error) {
    const message = cleanError(error)
    const log = await writeLog({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      siteId: input.siteId ?? null,
      meteringPointId: input.meteringPointId ?? null,
      eventKey: input.eventKey ?? null,
      templateKey: input.templateKey,
      recipientEmail: input.to,
      senderEmail: sender.senderEmail,
      replyToEmail: sender.replyTo ?? null,
      subject: null,
      senderMode: sender.mode,
      fromName: sender.fromName ?? null,
      domainVerifiedAt: sender.domainVerifiedAt ?? null,
      status: 'failed',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: message,
      idempotencyKey,
      metadata: {
        ...(input.metadata ?? {}),
        blocked_reason: 'email_template_contract_failed',
        variable_keys: Object.keys(input.variables ?? {}).sort(),
      },
    })
    return await blockedContractMail(input, log) ?? { ok: false, log, senderMode: sender.mode, error: message }
  }

  const templateSnapshot = {
    template_id: template.id,
    template_key: template.template_key,
    template_name: template.name,
    subject: template.subject,
    body_html: template.body_html,
    body_text: template.body_text,
    language: template.language,
    updated_at: template.updated_at,
  }

  const logInput: LogInput = {
    companyId: input.companyId,
    customerId: input.customerId ?? null,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
    eventKey: input.eventKey ?? null,
    templateKey: input.templateKey,
    recipientEmail: input.to,
    senderEmail: sender.senderEmail,
    replyToEmail: sender.replyTo ?? null,
    subject: rendered.subject,
    senderMode: sender.mode,
    fromName: sender.fromName ?? null,
    domainVerifiedAt: sender.domainVerifiedAt ?? null,
    templateVersion: String(template.updated_at ?? template.created_at ?? ''),
    status: 'queued',
    provider: 'resend',
    createdBy: input.createdBy ?? null,
    ...traceFields,
    idempotencyKey,
    metadata: {
      ...(input.metadata ?? {}),
      idempotency_key: idempotencyKey,
      sender_snapshot: {
        from: sender.from,
        sender_email: sender.senderEmail,
        reply_to: sender.replyTo ?? null,
        mode: sender.mode,
        domain_verified_at: sender.domainVerifiedAt ?? null,
      },
      template_snapshot: templateSnapshot,
      rendered_snapshot: { subject: rendered.subject, html: rendered.html, text: rendered.text },
    },
  }

  try {
    const mail = prepareTenantEmail({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      communicationLogId: logId,
      to: input.to,
      from: sender.from,
      replyTo: sender.replyTo ?? null,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      emailType: input.eventKey ?? input.templateKey,
      brandingSnapshot: {
        sender_mode: sender.mode,
        sender_email: sender.senderEmail,
        from_name: sender.fromName ?? null,
        domain_verified_at: sender.domainVerifiedAt ?? null,
      },
      requestId: null,
      traceId: null,
      delayMinutes: input.delayMinutes ?? 0,
      attachments: input.attachments ?? [],
    })
    const log = await writeLog(logInput, mail)
    if (log.id !== logId || log.metadata?.company_email_revision !== mail.id) {
      const current = await communicationLogOutboxState(input.companyId, log.id)
      if (current?.status === 'delivery_uncertain') {
        return { ok: false, log, senderMode: log.sender_mode ?? 'unknown', error: 'email_delivery_uncertain_requires_reconciliation' }
      }
      if (!current || log.metadata?.company_email_revision !== current.id) {
        const blocked = await blockedContractMail(input, log)
        if (blocked) return blocked
      }
      if (['sent', 'delivered'].includes(log.status) || (current && log.status === 'queued')) {
        return { ok: true, duplicate: true, log, senderMode: log.sender_mode ?? 'unknown' }
      }
      return { ok: false, log, senderMode: log.sender_mode ?? 'unknown', error: log.error_message ?? 'Utskicket har ändrats.' }
    }
    return { ok: true, log, senderMode: sender.mode }
  } catch (error) {
    console.warn('[email] enqueueTenantEmail failed', error)
    const message = cleanError(error)
    const failedLog = await writeLog({ ...logInput, status: 'failed', errorMessage: message })
    return await blockedContractMail(input, failedLog) ?? { ok: false, log: failedLog, senderMode: sender.mode, error: message }
  }
}
