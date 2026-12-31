import type { EdielMessageRow } from '@/lib/ediel/types'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type EdielOutboxStatus = 'draft' | 'prepared' | 'queued' | 'sending' | 'sent' | 'failed' | 'superseded' | 'blocked'

export type CreateEdielOutboxItemInput = {
  actorUserId: string
  message: EdielMessageRow
  sourceMessageId?: string | null
  status?: EdielOutboxStatus
  priority?: number
  lockKey?: string | null
  intentId?: string | null
  payload?: Record<string, unknown> | null
  /** First response origination may queue a newly inserted outbox, while an
   * existing retry/failed entry retains its established state. */
  queueOnlyIfInserted?: boolean
}

/** Raden har redan misslyckats. Ett nytt försök på samma rad kan inte skiljas från det förra i sändjournalen och blir
 * "osäker" fast inget skickats. Köa på nytt prövar bevisen och ger filen egna referenser (NY.03, TR-10). */
export class EdielOutboxFailedRowError extends Error {
  constructor(readonly outboxId: string) {
    super('Meddelandet kunde inte skickas tidigare. Öppna raden i utkorgen och välj Köa på nytt.')
    this.name = 'EdielOutboxFailedRowError'
  }
}

function isAcknowledgement(message: EdielMessageRow): boolean {
  return ['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(message.message_family)
}

function outboxLockKey(message: EdielMessageRow, sourceMessageId?: string | null): string {
  // An own ACK is the immutable response original, including its exact scope.
  // Several own objects/transactions can answer one inbound source.
  if (isAcknowledgement(message)) return [message.company_id ?? 'platform', message.environment, 'ack', message.id].join(':')
  return [
    message.company_id ?? 'platform',
    message.environment,
    sourceMessageId ?? message.related_message_id ?? message.id,
    message.message_family,
    message.ack_outcome ?? message.message_code,
  ].join(':')
}

function cleanText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function routeProfileIdForOutbox(input: CreateEdielOutboxItemInput): string | null {
  const messageRouteProfileId = cleanText(
    (input.message as EdielMessageRow & { route_profile_id?: string | null }).route_profile_id
  )
  if (messageRouteProfileId) return messageRouteProfileId

  return cleanText(input.payload?.route_profile_id) ?? cleanText(input.payload?.routeProfileId)
}

export async function createOutboxItem(input: CreateEdielOutboxItemInput): Promise<Record<string, unknown> | null> {
  let lockKey = isAcknowledgement(input.message) ? outboxLockKey(input.message) : input.lockKey ?? outboxLockKey(input.message, input.sourceMessageId)
  const row = {
    company_id: input.message.company_id ?? null,
    ediel_message_id: input.message.id,
    intent_id: input.intentId ?? input.message.intent_id ?? null,
    source_message_id: input.sourceMessageId ?? input.message.related_message_id ?? null,
    status: input.status ?? 'prepared',
    queued_at: (input.status ?? 'prepared') === 'queued' ? new Date().toISOString() : null,
    priority: input.priority ?? 100,
    lock_key: lockKey,
    message_family: input.message.message_family,
    message_code: String(input.message.message_code ?? ''),
    ack_outcome: input.message.ack_outcome ?? null,
    environment: input.message.environment,
    route_profile_id: routeProfileIdForOutbox(input),
    payload: input.payload ?? {},
    created_by: input.actorUserId,
    updated_by: input.actorUserId,
  }
  const outbox = tenantDb(row.company_id).from('ediel_outbox') as ReturnType<typeof supabaseService.from>

  const assertIdentity = (prior: Record<string, unknown>) => {
    if (prior.company_id !== row.company_id || prior.environment !== row.environment ||
        prior.ediel_message_id !== row.ediel_message_id || prior.source_message_id !== row.source_message_id ||
        prior.route_profile_id !== row.route_profile_id) {
      throw new Error('ediel_outbox_lock_identity_conflict')
    }
  }
  let saved: Record<string, unknown> | null = null
  let newlyQueued = false
  if (isAcknowledgement(input.message)) {
    // Retain the exact old message's entry even when its original lock predates
    // ACK-id keys. An ambiguous legacy history is held, never arbitrarily picked.
    const { data: existing, error: lookupError } = await outbox.select('*')
      .eq('ediel_message_id', row.ediel_message_id).eq('environment', row.environment).limit(2)
    if (lookupError) throw lookupError
    const entries = existing as Record<string, unknown>[] | null
    if (entries && entries.length > 1) throw new Error('ediel_outbox_message_identity_ambiguous')
    if (entries?.length) {
      saved = entries[0]
      assertIdentity(saved)
      const originalLock = typeof saved.lock_key === 'string' && saved.lock_key.trim() ? saved.lock_key : null
      if (!originalLock) throw new Error('ediel_outbox_original_lock_unavailable')
      lockKey = originalLock
    }
  }
  if (!saved) {
    // A first response's unique ACK-id key arbitrates concurrent origination.
    // ignoreDuplicates never overwrites an existing transport/retry state.
    const insertOnce = () => outbox
      .upsert(row, { onConflict: 'lock_key', ignoreDuplicates: true })
      .select('*').maybeSingle()
    const first = await insertOnce()
    // The FK check can deadlock with replay of the same inbound message.
    // Retry an explicitly rolled-back ACK insert once, with the same key.
    // Unknown outcomes, proxy errors and business messages never retry here.
    const rolledBackAck = isAcknowledgement(input.message) && first.data === null &&
      first.error?.code === '40P01' && (first.status === 400 || first.status === 500)
    const { data, error } = rolledBackAck ? await insertOnce() : first
    if (error) throw error
    saved = data as Record<string, unknown> | null
    newlyQueued = Boolean(saved)
    if (!saved) {
      const { data: existing, error: lookupError } = await outbox
        .select('*').eq('lock_key', lockKey).maybeSingle()
      if (lookupError) throw lookupError
      if (!existing) throw new Error('ediel_outbox_lock_conflict_without_row')
      saved = existing as Record<string, unknown>
      assertIdentity(saved)
    }
  }
  if (!newlyQueued) {
    const prior = saved
    if (!input.queueOnlyIfInserted && row.status === 'queued' && prior.status === 'failed') throw new EdielOutboxFailedRowError(String(prior.id))
    if (!input.queueOnlyIfInserted && row.status === 'queued' && ['draft', 'prepared'].includes(String(prior.status))) {
      const { data: updated, error: updateError } = await outbox
        .update({ status: 'queued', queued_at: row.queued_at, last_error: null, updated_by: input.actorUserId })
        .eq('id', prior.id as string)
        .in('status', ['draft', 'prepared'])
        .select('*').maybeSingle()
      if (updateError) throw updateError
      if (updated) { saved = updated as Record<string, unknown>; newlyQueued = true }
      else {
        const { data: current, error: currentError } = await outbox
          .select('*').eq('lock_key', lockKey).maybeSingle()
        if (currentError) throw currentError
        if (!current) throw new Error('ediel_outbox_lock_lost_during_retry')
        saved = current as Record<string, unknown>
      }
    }
  }

  if (newlyQueued) await createEdielMessageEvent({
    actorUserId: input.actorUserId,
    edielMessageId: input.message.id,
    // The journal follows the stored state: only a queued entry is 'queued' (OPS-1811B-21 variant).
    eventType: saved?.status === 'queued' ? 'queued' : saved?.status === 'draft' ? 'created' : 'prepared',
    eventStatus: 'info',
    message: saved?.status === 'queued' ? 'Ediel outbox item queued by backend automation.' : 'Ediel outbox item prepared by backend automation.',
    payload: {
      outboxItemId: saved?.id ?? null,
      outboxStatus: row.status,
      lockKey,
      sourceMessageId: row.source_message_id,
    },
  })

  return saved
}
