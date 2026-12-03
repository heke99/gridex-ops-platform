import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { enqueueWebhookDeliveriesForEventDetailed, type WebhookFanoutCounts } from '@/lib/integrations/webhooks'

export type DomainEventPayload = Record<string, unknown>

export type DomainEventInput = {
  companyId: string
  eventType: string
  aggregateType: string
  aggregateId: string
  subjectCustomerId?: string | null
  actorUserId?: string | null
  source?: string
  payload?: DomainEventPayload
  idempotencyKey?: string | null
}

export type DomainEventRow = {
  id: string
  company_id: string | null
  event_type: string
  aggregate_type: string
  aggregate_id: string
  subject_customer_id: string | null
  actor_user_id: string | null
  source: string
  event_version: number
  idempotency_key: string | null
  payload: DomainEventPayload
  occurred_at: string
  created_at: string
}

function isMissingReadinessSchema(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = (error as { message?: string } | null)?.message ?? ''
  return ['42P01', '42703', 'PGRST205', '42P10'].includes(code) || /schema cache|does not exist|column .* does not exist|no unique or exclusion constraint/i.test(message)
}

export async function attemptWebhookFanoutFastPath(eventId: string) {
  try {
    await processDomainEventWebhookFanout({ eventId, limit: 1 })
  } catch (error) {
    // The durable event_outbox row is already present and records the retry
    // state. A transient fan-out failure must not roll back or misclassify the
    // business operation that emitted the domain event.
    console.error('[domain-events] webhook fan-out deferred to cron', {
      eventId,
      error,
    })
  }
}

async function repairExistingEventFanout(existingEvent: DomainEventRow | null): Promise<DomainEventRow | null> {
  if (existingEvent) {
    await ensureWebhookFanoutJob(existingEvent)
    await attemptWebhookFanoutFastPath(existingEvent.id)
  }
  return existingEvent
}

async function reuseExistingDomainEvent(idempotencyKey: string): Promise<DomainEventRow | null> {
  const { data, error } = await supabaseService
    .from('domain_events')
    .select('*')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle()
  if (error) throw error
  return repairExistingEventFanout(data as DomainEventRow | null)
}

/** Recover the fan-out of an existing, evidence-bound event without inserting an event. */
export async function replayScopedDomainEvent(input: {
  companyId: string
  eventType: string
  aggregateType: string
  aggregateId: string
  subjectCustomerId: string
  source: string
  idempotencyKey: string
  historicalIdempotencyKey: string
  payloadEvidence: DomainEventPayload
}): Promise<DomainEventRow | null> {
  const { data, error } = await supabaseService
    .from('domain_events')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('event_type', input.eventType)
    .eq('aggregate_type', input.aggregateType)
    .eq('aggregate_id', input.aggregateId)
    .eq('subject_customer_id', input.subjectCustomerId)
    .eq('source', input.source)
    .in('idempotency_key', [input.idempotencyKey, input.historicalIdempotencyKey])
    .contains('payload', input.payloadEvidence)
    .limit(2)
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('domain_event_replay_receipt_unavailable')
  const existingEvent = data.find(row => row.idempotency_key === input.idempotencyKey)
    ?? data.find(row => row.idempotency_key === input.historicalIdempotencyKey)
  return repairExistingEventFanout((existingEvent as DomainEventRow | undefined) ?? null)
}

export async function emitDomainEvent(input: DomainEventInput): Promise<DomainEventRow | null> {
  const payload = {
    company_id: input.companyId,
    event_type: input.eventType,
    aggregate_type: input.aggregateType,
    aggregate_id: input.aggregateId,
    subject_customer_id: input.subjectCustomerId ?? null,
    actor_user_id: input.actorUserId ?? null,
    source: input.source ?? 'application',
    payload: input.payload ?? {},
    idempotency_key: input.idempotencyKey ?? null,
  }

  // Normal durable replays are expected to reuse the same event. Resolve the
  // existing row first so a healthy retry does not intentionally generate a
  // PostgreSQL 23505 error. The insert still handles 23505 below for the rare
  // concurrent race between this lookup and the write.
  if (input.idempotencyKey) {
    const existingEvent = await reuseExistingDomainEvent(input.idempotencyKey)
    if (existingEvent) return existingEvent
  }

  const { data, error } = await supabaseService
    .from('domain_events')
    .insert(payload)
    .select('*')
    .single()

  if (error) {
    if (input.idempotencyKey && error.code === '23505') {
      return reuseExistingDomainEvent(input.idempotencyKey)
    }

    if (isMissingReadinessSchema(error)) {
      throw new Error('domain_event_schema_not_ready')
    }
    throw error
  }

  const event = data as DomainEventRow
  await ensureWebhookFanoutJob(event)
  // Fast-path the fan-out for low latency. The durable event_outbox row remains
  // queued/failed until the cron confirms that webhook_deliveries were created.
  await attemptWebhookFanoutFastPath(event.id)
  return event
}

type FanoutJobRow = {
  id: string
  company_id: string | null
  domain_event_id: string
  status: string
  attempts: number
  max_attempts: number
  available_at: string
}

async function ensureWebhookFanoutJob(event: DomainEventRow) {
  const destinationKey = 'webhook_fanout_v1'
  // Replays should reuse the durable fan-out job instead of deliberately
  // colliding with event_outbox_unique_destination_idx. The insert below still
  // treats 23505 as a safe concurrent-race outcome.
  const existing = await supabaseService
    .from('event_outbox')
    .select('id')
    .eq('domain_event_id', event.id)
    .eq('destination_type', 'webhook')
    .eq('destination_key', destinationKey)
    .maybeSingle()
  if (existing.error) throw existing.error
  if (existing.data?.id) return String(existing.data.id)

  const { data, error } = await supabaseService
    .from('event_outbox')
    .insert({
      company_id: event.company_id,
      domain_event_id: event.id,
      destination_type: 'webhook',
      destination_key: destinationKey,
      status: 'queued',
      attempts: 0,
      max_attempts: 12,
      available_at: new Date().toISOString(),
      payload: { event_type: event.event_type, aggregate_type: event.aggregate_type, aggregate_id: event.aggregate_id },
    })
    .select('id')
    .single()
  if (error?.code === '23505') return null
  if (error) throw error
  return String(data.id)
}

function fanoutRetryAt(attempts: number) {
  const seconds = Math.min(3600, Math.max(30, 30 * Math.max(1, attempts) ** 2))
  return new Date(Date.now() + seconds * 1000).toISOString()
}

/** Global recovery in the scheduled worker; the single-event fast path recovers only its own job (API-128). */
async function recoverStaleWebhookFanoutJobs(eventId: string | null) {
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString()
  const now = new Date().toISOString()
  const recovery = supabaseService
    .from('event_outbox')
    .update({
      status: 'failed',
      available_at: now,
      last_error: 'webhook_fanout_recovered_after_stale_processing_lock',
      locked_at: null,
      locked_by: null,
      updated_at: now,
    })
    .eq('destination_type', 'webhook')
    .eq('destination_key', 'webhook_fanout_v1')
    .eq('status', 'processing')
    .lt('locked_at', staleBefore)
  const { error } = eventId ? await recovery.eq('domain_event_id', eventId) : await recovery
  if (error) throw error
}

type FanoutClaimReceipt = { id: string; locked_by: string; locked_at: string }

async function finalizeWebhookFanoutJob(receipt: FanoutClaimReceipt, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await supabaseService
    .from('event_outbox')
    .update({ ...patch, locked_at: null, locked_by: null, updated_at: new Date().toISOString() })
    .eq('id', receipt.id)
    .eq('status', 'processing')
    .eq('locked_by', receipt.locked_by)
    .eq('locked_at', receipt.locked_at)
    .select('id')
    .maybeSingle()
  if (error) throw error
  return Boolean(data?.id)
}

export async function processDomainEventWebhookFanout(input: {
  eventId?: string | null
  limit?: number
} = {}) {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
  await recoverStaleWebhookFanoutJobs(input.eventId ?? null)
  let query = supabaseService
    .from('event_outbox')
    .select('id,company_id,domain_event_id,status,attempts,max_attempts,available_at')
    .eq('destination_type', 'webhook')
    .eq('destination_key', 'webhook_fanout_v1')
    .in('status', ['queued', 'failed'])
    .lte('available_at', new Date().toISOString())
    .order('created_at', { ascending: true })
    .limit(limit)
  if (input.eventId) query = query.eq('domain_event_id', input.eventId)
  const { data, error } = await query
  if (error) throw error

  let processed = 0
  let completed = 0
  let failed = 0
  for (const candidate of (data ?? []) as FanoutJobRow[]) {
    const workerId = `webhook-fanout:${randomUUID()}`
    const { data: claimed, error: claimError } = await supabaseService
      .from('event_outbox')
      .update({
        status: 'processing',
        locked_at: new Date().toISOString(),
        locked_by: workerId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', candidate.id)
      .in('status', ['queued', 'failed'])
      .lte('available_at', new Date().toISOString())
      .select('id,status,locked_by,locked_at,attempts,max_attempts')
      .maybeSingle()
    if (claimError) throw claimError
    if (!claimed?.id) continue
    if (claimed.id !== candidate.id || claimed.status !== 'processing' || claimed.locked_by !== workerId ||
        typeof claimed.locked_at !== 'string' || !claimed.locked_at.trim()) {
      throw new Error('webhook_fanout_claim_invalid')
    }
    const receipt: FanoutClaimReceipt = { id: claimed.id, locked_by: claimed.locked_by, locked_at: claimed.locked_at }
    processed += 1
    const attempts = Number(claimed.attempts ?? 0) + 1
    try {
      const eventResult = await supabaseService
        .from('domain_events')
        .select('*')
        .eq('id', candidate.domain_event_id)
        .single()
      if (eventResult.error) throw eventResult.error
      const event = eventResult.data as DomainEventRow
      let fanout: WebhookFanoutCounts
      if (event.source === 'admin_webhook_test' && event.event_type === 'webhook.test') {
        const target = event.payload?.expected_subscription_id
        if (!event.company_id || event.aggregate_type !== 'webhook_subscription' || typeof target !== 'string'
          || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(target)
          || event.aggregate_id !== target || event.payload?.webhook_subscription_id !== target) {
          throw new Error('webhook_test_subscription_required')
        }
        fanout = await enqueueWebhookDeliveriesForEventDetailed(event, { subscriptionIds: [target], force: true, strict: true })
        if (fanout.matched === 0) throw new Error('webhook_test_subscription_not_available')
      } else {
        fanout = await enqueueWebhookDeliveriesForEventDetailed(event, { strict: true })
      }
      const committed = await finalizeWebhookFanoutJob(receipt, {
        status: 'sent',
        attempts,
        sent_at: new Date().toISOString(),
        last_error: null,
        payload: { delivery_count: fanout.matched, deliveries_created: fanout.created, deliveries_reused: fanout.reused },
      })
      if (committed) completed += 1
    } catch (fanoutError) {
      const terminal = attempts >= Number(claimed.max_attempts ?? 12)
      const message = fanoutError instanceof Error ? fanoutError.message : 'webhook_fanout_failed'
      const committed = await finalizeWebhookFanoutJob(receipt, {
        status: terminal ? 'dead_letter' : 'failed',
        attempts,
        available_at: terminal ? new Date().toISOString() : fanoutRetryAt(attempts),
        failed_at: terminal ? new Date().toISOString() : null,
        last_error: message,
      })
      if (committed) failed += 1
      if (input.eventId) throw fanoutError
    }
  }
  return { processed, completed, failed }
}

export async function listDomainEventsForCompany(input: {
  companyId: string
  eventType?: string | null
  allowedEventTypes?: readonly string[]
  customerId?: string | null
  limit?: number
  cursorOccurredBefore?: string | null
  cursorPosition?: { occurredAt: string; id: string } | null
  includeLookahead?: boolean
}): Promise<DomainEventRow[]> {
  const { allowedEventTypes, eventType } = input
  if (allowedEventTypes && (allowedEventTypes.length === 0 || (eventType && !allowedEventTypes.includes(eventType)))) return []

  let query = supabaseService
    .from('domain_events')
    .select('*')
    .eq('company_id', input.companyId)
    .order('occurred_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(Math.min(Math.max(input.limit ?? 100, 1), 100) + (input.includeLookahead ? 1 : 0))

  if (eventType) query = query.eq('event_type', eventType)
  else if (allowedEventTypes) query = query.in('event_type', allowedEventTypes)
  if (input.customerId) query = query.eq('subject_customer_id', input.customerId)
  if (input.cursorPosition) {
    const { occurredAt, id } = input.cursorPosition
    query = query.lte('occurred_at', occurredAt).or(`occurred_at.lt.${occurredAt},and(occurred_at.eq.${occurredAt},id.lt.${id})`)
  } else if (input.cursorOccurredBefore) {
    query = query.lt('occurred_at', input.cursorOccurredBefore)
  }

  const { data, error } = await query
  if (error) {
    if (isMissingReadinessSchema(error)) return []
    throw error
  }

  return (data ?? []) as DomainEventRow[]
}
