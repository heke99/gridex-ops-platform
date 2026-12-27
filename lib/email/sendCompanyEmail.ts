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
    return { ok: false, log, senderMode: 'missing_sender', error: message }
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
    return { ok: false, skipped: true, log, senderMode: sender.mode }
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
    return { ok: false, log, senderMode: sender.mode, error: message }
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
    return { ok: false, log, senderMode: sender.mode, error: message }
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
    return { ok: false, log: failedLog, senderMode: sender.mode, error: message }
  }
}
