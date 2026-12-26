import { supabaseService } from '@/lib/supabase/service'

export type CommunicationLog = {
  id: string
  company_id: string
  customer_id: string | null
  site_id: string | null
  metering_point_id: string | null
  channel: string
  event_key: string | null
  template_key: string | null
  recipient_email: string
  sender_email: string | null
  reply_to_email: string | null
  subject: string | null
  sender_mode?: string | null
  from_name?: string | null
  domain_verified_at?: string | null
  template_version?: string | null
  status: 'queued' | 'sent' | 'delivered' | 'bounced' | 'complained' | 'failed' | 'cancelled'
  provider: string | null
  provider_message_id: string | null
  sent_at: string | null
  delivered_at: string | null
  bounced_at: string | null
  complained_at?: string | null
  failed_at: string | null
  error_message: string | null
  created_by: string | null
  customer_number?: string | null
  external_customer_id?: string | null
  contract_id?: string | null
  metadata?: Record<string, unknown> | null
  handled_at?: string | null
  handled_by?: string | null
  handled_note?: string | null
  idempotency_key?: string | null
  created_at: string
}

type CreateCommunicationLogInput = {
  companyId: string
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  eventKey?: string | null
  templateKey?: string | null
  recipientEmail: string
  senderEmail?: string | null
  replyToEmail?: string | null
  subject?: string | null
  senderMode?: string | null
  fromName?: string | null
  domainVerifiedAt?: string | null
  templateVersion?: string | null
  status?: CommunicationLog['status']
  provider?: string | null
  createdBy?: string | null
  errorMessage?: string | null
  customerNumber?: string | null
  externalCustomerId?: string | null
  contractId?: string | null
  metadata?: Record<string, unknown>
  idempotencyKey?: string | null
}

export function communicationLogValues(input: CreateCommunicationLogInput) {
  return {
    company_id: input.companyId,
    customer_id: input.customerId ?? null,
    site_id: input.siteId ?? null,
    metering_point_id: input.meteringPointId ?? null,
    channel: 'email',
    event_key: input.eventKey ?? null,
    template_key: input.templateKey ?? null,
    recipient_email: input.recipientEmail,
    sender_email: input.senderEmail ?? null,
    reply_to_email: input.replyToEmail ?? null,
    subject: input.subject ?? null,
    sender_mode: input.senderMode ?? null,
    from_name: input.fromName ?? null,
    domain_verified_at: input.domainVerifiedAt ?? null,
    template_version: input.templateVersion ?? null,
    status: input.status ?? 'queued',
    provider: input.provider ?? 'resend',
    created_by: input.createdBy ?? null,
    error_message: input.errorMessage ?? null,
    customer_number: input.customerNumber ?? null,
    external_customer_id: input.externalCustomerId ?? null,
    contract_id: input.contractId ?? null,
    metadata: input.metadata ?? {},
    idempotency_key: input.idempotencyKey ?? null,
    failed_at: input.status === 'failed' ? new Date().toISOString() : null,
  }
}

export async function createCommunicationLog(input: CreateCommunicationLogInput) {
  const { data, error } = await supabaseService
    .from('communication_logs')
    .insert(communicationLogValues(input))
    .select('*')
    .single()

  if (error) throw error
  return data as CommunicationLog
}

export async function findCommunicationLogByIdempotencyKey(companyId: string, idempotencyKey: string): Promise<CommunicationLog | null> {
  const { data, error } = await supabaseService
    .from('communication_logs')
    .select('*')
    .eq('company_id', companyId)
    .eq('idempotency_key', idempotencyKey)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }

  return data as CommunicationLog | null
}

// Delivery state is monotonic. Resend webhooks may arrive out of order (a
// late `email.sent` after `email.bounced`, `email.delivered` after a
// complaint), so every transition is guarded by its allowed predecessor
// statuses. Terminal states (failed, bounced, complained, cancelled) are never
// left again and an error message is never cleared by a downgrade.
export const COMMUNICATION_TERMINAL_STATUSES = ['failed', 'bounced', 'complained', 'cancelled'] as const

const ALLOWED_PREDECESSORS: Record<'sent' | 'delivered' | 'failed' | 'bounced' | 'complained', CommunicationLog['status'][]> = {
  sent: ['queued', 'sent'],
  delivered: ['queued', 'sent', 'delivered'],
  failed: ['queued', 'sent', 'delivered', 'failed'],
  bounced: ['queued', 'sent', 'delivered', 'bounced'],
  complained: ['queued', 'sent', 'delivered', 'complained'],
}

// A provider event can be delayed after lookup. Both the write and fallback
// read must still refer to that particular tenant and receipt.
type LogRef = string | CommunicationLog

async function loadCommunicationLog(log: LogRef): Promise<CommunicationLog> {
  const query = supabaseService
    .from('communication_logs')
    .select('*')
    .eq('id', typeof log === 'string' ? log : log.id)
  if (typeof log !== 'string') query.eq('company_id', log.company_id).eq('provider', log.provider).eq('provider_message_id', log.provider_message_id)
  const { data, error } = await query.single()
  if (error) throw error
  return data as CommunicationLog
}

async function guardedStatusUpdate(
  log: LogRef,
  target: keyof typeof ALLOWED_PREDECESSORS,
  patch: Record<string, unknown>,
): Promise<CommunicationLog> {
  const query = supabaseService
    .from('communication_logs')
    .update({ ...patch, status: target })
    .eq('id', typeof log === 'string' ? log : log.id)
    .in('status', ALLOWED_PREDECESSORS[target])
  if (typeof log !== 'string') query.eq('company_id', log.company_id).eq('provider', log.provider).eq('provider_message_id', log.provider_message_id)
  const { data, error } = await query.select('*').maybeSingle()

  if (error) throw error
  // No row matched the predecessor guard: the log is already in a later or
  // terminal state. Keep it untouched and return the current row.
  return (data as CommunicationLog | null) ?? loadCommunicationLog(log)
}

// A successful retry supersedes a local failure, even if the earlier failure
// reached the log after the retry. Provider receipts and outcomes are final here.
async function finishOutboxLog(logId: string, companyId: string, patch: Record<string, unknown>, outboxId?: string) {
  const query = supabaseService.from('communication_logs')
    .update(patch).eq('company_id', companyId).eq('id', logId)
    .in('status', patch.status === 'sent' ? ['queued', 'failed'] : ['queued'])
    .is('provider_message_id', null).is('sent_at', null)
    .is('delivered_at', null).is('bounced_at', null).is('complained_at', null)
  if (outboxId) query.or(`metadata->>company_email_revision.is.null,metadata->>company_email_revision.eq.${outboxId}`)
  const { data, error } = await query.select('*').maybeSingle()
  if (error) throw error
  return data as CommunicationLog | null
}

export function markCommunicationSent(log: LogRef, providerMessageId: string): Promise<CommunicationLog>
export function markCommunicationSent(logId: string, providerMessageId: string, outboxCompanyId: string, sentAt?: string, outboxId?: string): Promise<CommunicationLog | null>
export async function markCommunicationSent(log: LogRef, providerMessageId: string, outboxCompanyId?: string, sentAt?: string, outboxId?: string) {
  const patch = {
    provider_message_id: providerMessageId,
    sent_at: (typeof log === 'string' ? sentAt : log.sent_at) ?? new Date().toISOString(),
    error_message: null,
  }
  return outboxCompanyId === undefined || typeof log !== 'string'
    ? guardedStatusUpdate(log, 'sent', patch)
    : finishOutboxLog(log, outboxCompanyId, { ...patch, status: 'sent', failed_at: null }, outboxId)
}

export function markCommunicationFailed(log: LogRef, errorMessage: string): Promise<CommunicationLog>
export function markCommunicationFailed(logId: string, errorMessage: string, outboxCompanyId: string, outboxId?: string): Promise<CommunicationLog | null>
export async function markCommunicationFailed(log: LogRef, errorMessage: string, outboxCompanyId?: string, outboxId?: string) {
  const patch = {
    error_message: errorMessage,
    failed_at: new Date().toISOString(),
  }
  return outboxCompanyId === undefined || typeof log !== 'string'
    ? guardedStatusUpdate(log, 'failed', patch)
    : finishOutboxLog(log, outboxCompanyId, { ...patch, status: 'failed' }, outboxId)
}

export async function markCommunicationDelivered(log: LogRef, occurredAt: string) {
  return guardedStatusUpdate(log, 'delivered', {
    delivered_at: occurredAt,
    error_message: null,
  })
}

export async function markCommunicationBounced(log: LogRef, errorMessage: string, occurredAt: string) {
  return guardedStatusUpdate(log, 'bounced', {
    error_message: errorMessage,
    bounced_at: occurredAt,
  })
}

export async function markCommunicationComplained(log: LogRef, errorMessage: string, occurredAt: string) {
  // Complaints get their own timestamp — bounced_at must only ever mean
  // bounce, otherwise reporting conflates the two failure modes.
  try {
    return await guardedStatusUpdate(log, 'complained', {
      error_message: errorMessage,
      complained_at: occurredAt,
    })
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    // Pre-migration schema without complained_at: keep the status transition.
    if (code === '42703' || code === 'PGRST204') {
      return guardedStatusUpdate(log, 'complained', { error_message: errorMessage })
    }
    throw error
  }
}

export async function getCustomerCommunicationLogs(companyId: string, customerId: string): Promise<CommunicationLog[]> {
  const { data, error } = await supabaseService
    .from('communication_logs')
    .select('*')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return []
    throw error
  }

  return (data ?? []) as CommunicationLog[]
}

export async function getCompanyCommunicationLogs(
  companyId: string,
  filters: { status?: string; eventKey?: string; limit?: number } = {}
): Promise<CommunicationLog[]> {
  let query = supabaseService
    .from('communication_logs')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(filters.limit ?? 20)

  if (filters.status) query = query.eq('status', filters.status)
  if (filters.eventKey) query = query.eq('event_key', filters.eventKey)

  const { data, error } = await query
  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return []
    throw error
  }

  return (data ?? []) as CommunicationLog[]
}
