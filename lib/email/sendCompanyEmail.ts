import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { getEffectiveSender } from './companyEmailSettings'
import {
  createCommunicationLog,
  findCommunicationLogByIdempotencyKey,
  markCommunicationFailed,
  replaceCommunicationLog,
  type CommunicationLog,
} from './communicationLogs'
import { getCompanyEmailTemplate } from './emailTemplates'
import { enqueueTenantEmail, holdTenantEmail } from './emailOutbox'
import { isLegalOrCritical } from './legalCriticalEmail'
import { renderEmailTemplate, type EmailTemplateVariables } from './templateRenderer'
import type { EmailAttachment } from './providers/types'
import {
  VERIFIED_SENDER_HELD_MESSAGE,
  VERIFIED_SENDER_REQUIRED,
  VERIFIED_SENDER_REQUIRED_EXPIRED,
  isVerifiedSenderRequiredError,
  normalizeEmailAudience,
  type EmailAudience,
} from './verifiedSenderRule'
import { cancelHeldOutboxRow, ensureVerifiedSenderOperatorTasks, releaseHeldOutboxRow } from './verifiedSenderHold'

export { isLegalOrCritical, LEGAL_OR_CRITICAL_EMAIL_KEYS } from './legalCriticalEmail'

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
  /**
   * Owner decision 2026-12-20 ("Alla kundmejl"): customer unless stated. A customer mail goes only
   * from the company's own verified sender; without one it is held, never sent from the platform
   * sender. Only staff and internal mail passes 'internal' and may still use the platform sender.
   */
  audience?: EmailAudience
  /** Kept for callers that asked for a verified domain before the rule; customer mail always requires one. */
  requireVerifiedDomain?: boolean
}

function cleanError(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return 'Utskicket kunde inte skickas. Kontrollera e-postinställningarna och försök igen.'
}

/** The stored communication-log key; exported so a caller can find its own log again. */
export function defaultEmailIdempotencyKey(input: Pick<SendCompanyEmailInput, 'companyId' | 'customerId' | 'eventKey' | 'templateKey' | 'to' | 'idempotencyKey'>) {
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

async function communicationLogOutboxState(logId: string) {
  const { data, error } = await supabaseService
    .from('tenant_email_outbox')
    .select('status')
    .eq('communication_log_id', logId)
    .in('status', ['delivery_uncertain', 'queued', 'processing', 'sent'])
    // Uncertain sorts first; one snapshot also covers processing becoming uncertain.
    .order('status', { ascending: true })
    .limit(1)

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }

  if (data?.[0]?.status === 'delivery_uncertain') return 'delivery_uncertain'
  return data?.length ? 'active' : null
}

type HeldOutboxState = {
  id: string
  status: string
  blocked_reason: string | null
  company_id: string
  communication_log_id: string | null
  created_at: string
  next_attempt_at: string | null
  branding_snapshot: Record<string, unknown> | null
}

/** The held outbox row of one communication log, scoped to its company. */
async function heldOutboxRowForLog(companyId: string, logId: string) {
  const { data, error } = await (tenantSelect(companyId, 'tenant_email_outbox',
    'id,status,blocked_reason,company_id,communication_log_id,created_at,next_attempt_at,branding_snapshot')
    .eq('communication_log_id', logId)
    .eq('status', 'blocked_tenant_state')
    .in('blocked_reason', [VERIFIED_SENDER_REQUIRED, VERIFIED_SENDER_REQUIRED_EXPIRED])
    .order('created_at', { ascending: false })
    .limit(1) as unknown as PromiseLike<{ data: HeldOutboxState[] | null; error: { code?: string } | null }>)
  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }
  const row = data?.[0]
  return row && row.company_id === companyId ? row : null
}

function isHeldLog(log: CommunicationLog | null | undefined) {
  return log?.status === 'blocked' && log.metadata?.blocked_reason === VERIFIED_SENDER_REQUIRED
}

/** The exact contract of a customer mail held for a verified sender: never thrown, never sent. */
function heldResult(log: CommunicationLog) {
  return {
    ok: false,
    held: true as const,
    error: VERIFIED_SENDER_REQUIRED,
    senderMode: VERIFIED_SENDER_REQUIRED,
    log,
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
  // A forgotten audience is customer mail and fails closed; requireVerifiedDomain is customer mail too.
  const audience: EmailAudience = input.requireVerifiedDomain ? 'customer' : normalizeEmailAudience(input.audience)
  const legalOrCritical = isLegalOrCritical(input)
  const traceFields = communicationTraceFields(input)
  const idempotencyKey = defaultEmailIdempotencyKey(input)
  const existingLog = await findCommunicationLogByIdempotencyKey(input.companyId, idempotencyKey)

  const outboxState = existingLog ? await communicationLogOutboxState(existingLog.id) : null
  // Keep the original row/key for reconciliation; a new row could send twice.
  if (existingLog && outboxState === 'delivery_uncertain') {
    return {
      ok: false,
      log: existingLog,
      senderMode: existingLog.sender_mode ?? 'unknown',
      error: 'email_delivery_uncertain_requires_reconciliation',
    }
  }

  if (existingLog && ['sent', 'delivered'].includes(existingLog.status)) {
    return { ok: true, duplicate: true, log: existingLog, senderMode: existingLog.sender_mode ?? 'unknown' }
  }

  if (existingLog?.status === 'queued' && outboxState === 'active') {
    return { ok: true, duplicate: true, log: existingLog, senderMode: existingLog.sender_mode ?? 'unknown' }
  }

  // The same mail is already held for a verified sender: it is never queued a second time. Also
  // checked for a queued log, in case the worker held the row but could not mark its log.
  if (existingLog && (isHeldLog(existingLog) || existingLog.status === 'queued')) {
    const heldRow = await heldOutboxRowForLog(input.companyId, existingLog.id)
    if (heldRow) {
      let verifiedSender: Awaited<ReturnType<typeof getEffectiveSender>> | null = null
      try {
        verifiedSender = await getEffectiveSender(input.companyId, { audience: 'customer', legalOrCritical, requireSendReady: true })
      } catch (error) {
        if (!isVerifiedSenderRequiredError(error)) throw error
      }
      if (!verifiedSender || verifiedSender.mode !== 'verified_domain') {
        await ensureVerifiedSenderOperatorTasks({
          companyId: input.companyId, communicationLogId: existingLog.id, outboxId: heldRow.id,
          customerId: existingLog.customer_id ?? input.customerId ?? null, eventKey: input.eventKey ?? null,
          templateKey: input.templateKey, legalOrCritical,
        })
        return heldResult(existingLog)
      }
      if (heldRow.blocked_reason === VERIFIED_SENDER_REQUIRED) {
        // Verified now: the held mail itself is released, once, with its own idempotency key.
        const won = await releaseHeldOutboxRow(input.companyId, heldRow, verifiedSender)
        const current = await findCommunicationLogByIdempotencyKey(input.companyId, idempotencyKey)
        if (won) return { ok: true, released: true as const, log: current ?? existingLog, senderMode: verifiedSender.mode }
        return { ok: true, duplicate: true, log: current ?? existingLog, senderMode: current?.sender_mode ?? verifiedSender.mode }
      }
      // Past the release cut-off the caller asks again explicitly: the old held copy is cancelled
      // and the mail is rendered afresh below (same log and key). Lost the race: already handled.
      if (!(await cancelHeldOutboxRow(input.companyId, heldRow.id))) {
        const current = await findCommunicationLogByIdempotencyKey(input.companyId, idempotencyKey)
        return { ok: true, duplicate: true, log: current ?? existingLog, senderMode: current?.sender_mode ?? verifiedSender.mode }
      }
    }
  }

  const reusableLog = existingLog && !['sent', 'delivered'].includes(existingLog.status) ? existingLog : null
  const writeLog = (payload: Parameters<typeof createCommunicationLog>[0]) => reusableLog
    ? replaceCommunicationLog(reusableLog.id, payload)
    : createCommunicationLog(payload)

  let sender: Awaited<ReturnType<typeof getEffectiveSender>> | null = null
  try {
    sender = await getEffectiveSender(input.companyId, { legalOrCritical, audience, requireSendReady: true })
  } catch (error) {
    // Owner decision 2026-12-20: a customer mail without a verified sender is held, not failed.
    if (!(audience === 'customer' && isVerifiedSenderRequiredError(error))) {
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
  }
  // Sender fields of the log: the verified sender, or none while the mail is held.
  const senderFields = sender
    ? {
        senderEmail: sender.senderEmail,
        replyToEmail: sender.replyTo ?? null,
        senderMode: sender.mode as string,
        fromName: sender.fromName ?? null,
        domainVerifiedAt: sender.domainVerifiedAt ?? null,
      }
    : { senderEmail: null, replyToEmail: null, senderMode: VERIFIED_SENDER_REQUIRED as string, fromName: null, domainVerifiedAt: null }
  const senderMode = senderFields.senderMode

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
      ...senderFields,
      subject: null,
      status: 'cancelled',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: 'Automatiskt utskick är avstängt.',
      idempotencyKey,
      metadata: { ...(input.metadata ?? {}), blocked_reason: 'email_event_rule_disabled' },
    })
    return { ok: false, skipped: true, log, senderMode }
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
      ...senderFields,
      subject: null,
      status: 'failed',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: message,
      idempotencyKey,
      metadata: { ...(input.metadata ?? {}), blocked_reason: 'missing_or_inactive_template' },
    })
    return { ok: false, log, senderMode, error: message }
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
      ...senderFields,
      subject: null,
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
    return { ok: false, log, senderMode, error: message }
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

  const renderedSnapshot = { subject: rendered.subject, html: rendered.html, text: rendered.text }
  const templateVersion = String(template.updated_at ?? template.created_at ?? '')

  if (!sender) {
    // Held: the rendered mail waits without a from address; nothing reaches the provider.
    const heldLog = await writeLog({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      siteId: input.siteId ?? null,
      meteringPointId: input.meteringPointId ?? null,
      eventKey: input.eventKey ?? null,
      templateKey: input.templateKey,
      recipientEmail: input.to,
      ...senderFields,
      subject: rendered.subject,
      templateVersion,
      status: 'blocked',
      provider: 'resend',
      createdBy: input.createdBy ?? null,
      ...traceFields,
      errorMessage: VERIFIED_SENDER_HELD_MESSAGE,
      idempotencyKey,
      metadata: {
        ...(input.metadata ?? {}),
        idempotency_key: idempotencyKey,
        blocked_reason: VERIFIED_SENDER_REQUIRED,
        email_audience: 'customer',
        legal_or_critical: legalOrCritical,
        held_at: new Date().toISOString(),
        template_snapshot: templateSnapshot,
        rendered_snapshot: renderedSnapshot,
      },
    })
    let heldOutboxId: string
    try {
      const held = await holdTenantEmail({
        companyId: input.companyId,
        customerId: input.customerId ?? null,
        communicationLogId: heldLog.id,
        to: input.to,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        emailType: input.eventKey ?? input.templateKey,
        brandingSnapshot: { legal_or_critical: legalOrCritical },
        requestId: null,
        traceId: null,
        delayMinutes: input.delayMinutes ?? 0,
        attachments: input.attachments ?? [],
      })
      heldOutboxId = held.id
    } catch (error) {
      console.warn('[email] holdTenantEmail failed', error)
      const message = cleanError(error)
      const failedLog = await markCommunicationFailed(heldLog.id, message)
      return { ok: false, log: failedLog, senderMode, error: message }
    }
    await ensureVerifiedSenderOperatorTasks({
      companyId: input.companyId, communicationLogId: heldLog.id, outboxId: heldOutboxId,
      customerId: input.customerId ?? null, eventKey: input.eventKey ?? null, templateKey: input.templateKey, legalOrCritical,
    })
    return heldResult(heldLog)
  }

  const log = await writeLog({
    companyId: input.companyId,
    customerId: input.customerId ?? null,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
    eventKey: input.eventKey ?? null,
    templateKey: input.templateKey,
    recipientEmail: input.to,
    ...senderFields,
    subject: rendered.subject,
    templateVersion,
    status: 'queued',
    provider: 'resend',
    createdBy: input.createdBy ?? null,
    ...traceFields,
    idempotencyKey,
    metadata: {
      ...(input.metadata ?? {}),
      idempotency_key: idempotencyKey,
      ...(audience === 'internal' ? { email_audience: 'internal' } : {}),
      sender_snapshot: {
        from: sender.from,
        sender_email: sender.senderEmail,
        reply_to: sender.replyTo ?? null,
        mode: sender.mode,
        domain_verified_at: sender.domainVerifiedAt ?? null,
      },
      template_snapshot: templateSnapshot,
      rendered_snapshot: renderedSnapshot,
    },
  })

  try {
    await enqueueTenantEmail({
      companyId: input.companyId,
      customerId: input.customerId ?? null,
      communicationLogId: log.id,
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
      audience,
      requestId: null,
      traceId: null,
      delayMinutes: input.delayMinutes ?? 0,
      attachments: input.attachments ?? [],
    })
    return { ok: true, log, senderMode: sender.mode }
  } catch (error) {
    console.warn('[email] enqueueTenantEmail failed', error)
    const message = cleanError(error)
    const failedLog = await markCommunicationFailed(log.id, message)
    return { ok: false, log: failedLog, senderMode: sender.mode, error: message }
  }
}

/** Every outcome of sendCompanyEmail; a held customer mail is `{ ok: false, held: true, error: 'verified_sender_required', ... }`. */
export type SendCompanyEmailResult = Awaited<ReturnType<typeof sendCompanyEmail>>
