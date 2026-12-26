// R44.3 rad 230 (PROV.A27, EDI-avtalet § 7.5): återkallelsebevakningen för en sändning med
// osäker leverans. Databasen öppnar bevakningen när utkorgen sparar delivery_uncertain.
// Här binds sändningsförsöket, kontakten med motparten och den avtalade fristen till
// withdrawalReview. Bedömningen sänder ingenting och skapar ingen ny köpost.
import { withdrawalReview } from '@/lib/ediel/sla/ackFollowUp'
import { supabaseService } from '@/lib/supabase/service'
import { instantMicros } from '@/lib/time/instantMicros'

export const WITHDRAWAL_WATCH_ISSUE = 'ediel_withdrawal_watch'
/** Kontakt före omsändning när återkallelsebevakning saknas (CONTRL eller ett tidigare osäkert försök). */
export const RESEND_CONTACT_ISSUE = 'ediel_resend_contact'
export type WithdrawalReviewResult = ReturnType<typeof withdrawalReview>
export type WithdrawalDeadline = {
  /** Den faktiska tidpunkten då fristen för mottagningsbekräftelse går ut enligt avtalet. */
  expiresAt: string
  agreementReference: string
  /** true när Ediel-anvisningarna föreskriver ett särskilt meddelande för återkallelsen. */
  prescribed: boolean
}
export const CONTACT_CHANNELS = ['phone', 'email', 'ediel_portal', 'other'] as const
export type WithdrawalContact = {
  contactedAt: string
  /** Hur kontakten togs. */
  channel: typeof CONTACT_CHANNELS[number]
  counterpartyContact: string
  reference: string
  outcome: 'received' | 'missing' | 'unknown'
  /** Vad motparten bekräftade, med handläggarens ord. */
  confirmation: string
  /** Motpartens uppgivna mottagningstid. Krävs när utfallet är received. */
  reportedReceivedAt?: string
  /** Motparten har godkänt att filen sänds om. Krävs för UTILTS. */
  resendAgreed?: boolean
}
type Recorded<T> = T & { recordedAt: string; recordedBy: string }
export type WithdrawalWatch = {
  messageId: string
  environment: 'test' | 'production'
  attempts: Array<{ outboxId: string; attemptId: string; uncertainAt: string }>
  deadline: Recorded<WithdrawalDeadline> | null
  contact: Recorded<WithdrawalContact> | null
  delivery: 'in_time' | 'missing' | 'late' | 'unknown'
  /** Motpartens första svar på originalet, när ett sådant är mottaget och kopplat. */
  acknowledgedAt: string | null
  review: WithdrawalReviewResult
}

type Row = Record<string, unknown>
const record = (value: unknown): Row | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null
type WatchRpc = 'gridex_prepare_ediel_withdrawal_sweep_v1' | 'gridex_ediel_withdrawal_watch_scope_v1' | 'gridex_record_ediel_withdrawal_fact_v1' | 'gridex_save_ediel_withdrawal_review_v1' | 'gridex_ediel_resend_evidence_v1' | 'gridex_ediel_outbox_possibly_delivered_v1'
function rpc(name: WatchRpc, args: Row) {
  return (supabaseService.rpc as unknown as (name: WatchRpc, args: Row) => PromiseLike<{ data: unknown; error: { message?: string } | null }>).call(supabaseService, name, args)
}

/** Ett mottaget svar visar mottagningen. Annars gäller motpartens uppgift. Tystnad är okänt. */
function deliveryOutcome(expiresAt: string | null, acknowledgedAt: string | null, contact: WithdrawalContact | null): WithdrawalWatch['delivery'] {
  const received = acknowledgedAt ?? (contact?.outcome === 'received' ? contact.reportedReceivedAt ?? null : null)
  if (received === null) return contact?.outcome === 'missing' ? 'missing' : 'unknown'
  const at = instantMicros(received), limit = expiresAt === null ? null : instantMicros(expiresAt)
  if (at === null || limit === null) return 'unknown'
  return at <= limit ? 'in_time' : 'late'
}

export async function readWithdrawalWatch(input: { companyId: string; messageId: string; checkedAt?: string }): Promise<WithdrawalWatch | null> {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const [item, message, replies] = await Promise.all([
    supabaseService.from('ediel_manual_review_items').select('id,payload')
      .eq('company_id', input.companyId).eq('ediel_message_id', input.messageId).eq('issue_type', WITHDRAWAL_WATCH_ISSUE).maybeSingle(),
    supabaseService.from('ediel_messages').select('id,company_id,environment,direction,transaction_reference,interchange_reference,sender_ediel_id,receiver_ediel_id')
      .eq('company_id', input.companyId).eq('id', input.messageId).eq('direction', 'outbound').maybeSingle(),
    supabaseService.from('ediel_messages').select('message_received_at')
      .eq('company_id', input.companyId).eq('related_message_id', input.messageId).eq('direction', 'inbound')
      .in('message_family', ['CONTRL', 'APERAK', 'UTILTS_ERR']).not('message_received_at', 'is', null)
      .order('message_received_at', { ascending: true }).limit(1),
  ])
  for (const result of [item, message, replies]) if (result.error) throw result.error
  const payload = record((item.data as Row | null)?.payload)
  const original = message.data as Row | null
  if (!payload || !original || (original.environment !== 'test' && original.environment !== 'production') || payload.environment !== original.environment) return null

  const deadline = record(payload.deadline) as Recorded<WithdrawalDeadline> | null
  const contact = record(payload.contact) as Recorded<WithdrawalContact> | null
  const acknowledged = ((replies.data ?? []) as Row[])[0]?.message_received_at
  const acknowledgedAt = typeof acknowledged === 'string' ? acknowledged : null
  const delivery = deliveryOutcome(deadline?.expiresAt ?? null, acknowledgedAt, contact)
  const scope = {
    company: input.companyId, environment: original.environment, original: input.messageId,
    transaction: String(original.transaction_reference ?? original.interchange_reference ?? input.messageId),
    principal: String(original.sender_ediel_id ?? ''), counterparty: String(original.receiver_ediel_id ?? ''),
  } as const
  return {
    messageId: input.messageId, environment: original.environment, deadline, contact, delivery, acknowledgedAt,
    attempts: Array.isArray(payload.attempts) ? payload.attempts as WithdrawalWatch['attempts'] : [],
    review: withdrawalReview({
      scope, checkedAt, delivery, prescribed: deadline?.prescribed ?? null,
      expiry: deadline ? { scope, at: deadline.expiresAt, verified: Boolean(deadline.agreementReference) } : null,
    }),
  }
}

/** Bevakningen för en utkorgspost i det valda bolaget (null: plattformens läsning över bolag). */
export async function readWithdrawalWatchForOutbox(input: { outboxId: string; companyId: string | null }): Promise<{ companyId: string; watch: WithdrawalWatch } | null> {
  const { data, error } = await rpc('gridex_ediel_withdrawal_watch_scope_v1', { p_outbox_id: input.outboxId, p_company_id: input.companyId })
  if (error) throw error
  const scope = record(data)
  if (typeof scope?.companyId !== 'string' || typeof scope.messageId !== 'string') return null
  const watch = await readWithdrawalWatch({ companyId: scope.companyId, messageId: scope.messageId })
  return watch ? { companyId: scope.companyId, watch } : null
}

export type ResendContactCase = { companyId: string; messageId: string; attemptId: string | null; contact: Recorded<WithdrawalContact> | null }

export type ResendEvidence = { messageId: string; messageFamily: string | null; attemptId: string | null; uncertain: boolean; blocker: string | null; contactOutcome: string | null }

/** NY.03: databasens svar på om filen kan ha lämnat oss och om en omsändning är styrkt. null: raden finns inte i bolaget. */
export async function readResendEvidence(input: { outboxId: string; companyId: string }): Promise<ResendEvidence | null> {
  const { data, error } = await rpc('gridex_ediel_resend_evidence_v1', { p_company_id: input.companyId, p_outbox_id: input.outboxId })
  if (error) throw error
  if (data === null) return null
  const row = record(data), text = (value: unknown) => typeof value === 'string' ? value : null
  if (typeof row?.messageId !== 'string' || typeof row.uncertain !== 'boolean') throw new Error('ediel_resend_evidence_invalid')
  return { messageId: row.messageId, messageFamily: text(row.messageFamily), attemptId: text(row.attemptId), uncertain: row.uncertain, blocker: text(row.blocker), contactOutcome: text(record(row.contact)?.outcome) }
}

/** NY.03: de av listans rader vars fil kan ha lämnat oss. null: uppgiften kunde inte läsas. */
export async function readPossiblyDelivered(input: { outboxIds: string[]; companyId: string | null }): Promise<ReadonlySet<string> | null> {
  if (input.outboxIds.length === 0) return new Set()
  try {
    const { data, error } = await rpc('gridex_ediel_outbox_possibly_delivered_v1', { p_outbox_ids: input.outboxIds, p_company_id: input.companyId })
    return error || !Array.isArray(data) ? null : new Set(data.filter((id): id is string => typeof id === 'string'))
  } catch {
    return null
  }
}

/** NY.03: en rad vars fil kan ha lämnat oss. Kontakten krävs innan den kan köas om. */
export async function readResendContactForOutbox(input: { outboxId: string; companyId: string | null }): Promise<ResendContactCase | null> {
  const { data, error } = await rpc('gridex_ediel_withdrawal_watch_scope_v1', { p_outbox_id: input.outboxId, p_company_id: input.companyId })
  if (error) throw error
  const scope = record(data)
  if (typeof scope?.companyId !== 'string' || typeof scope.messageId !== 'string') return null
  const { companyId, messageId } = scope as { companyId: string; messageId: string }
  const evidence = await readResendEvidence({ outboxId: input.outboxId, companyId })
  if (!evidence?.uncertain) return null
  const item = await supabaseService.from('ediel_manual_review_items').select('payload')
    .eq('company_id', companyId).eq('ediel_message_id', messageId).eq('issue_type', RESEND_CONTACT_ISSUE).maybeSingle()
  if (item.error) throw item.error
  return { companyId, messageId, attemptId: evidence.attemptId,
    contact: record(record((item.data as Row | null)?.payload)?.contact) as Recorded<WithdrawalContact> | null }
}

async function saveReview(companyId: string, watch: WithdrawalWatch, checkedAt: string): Promise<'saved' | 'notified'> {
  const { data, error } = await rpc('gridex_save_ediel_withdrawal_review_v1', {
    p_company_id: companyId, p_message_id: watch.messageId, p_review: watch.review, p_checked_at: checkedAt,
  })
  if (error) throw error
  if (data !== 'saved' && data !== 'notified') throw new Error('ediel_withdrawal_review_unconfirmed')
  return data
}

export class WithdrawalFactError extends Error {
  constructor(readonly code: string) { super(code) }
}
const FACT_REFUSALS = ['withdrawal_watch_forbidden', 'withdrawal_watch_facts_invalid', 'withdrawal_watch_not_found', 'withdrawal_watch_contact_before_attempt'] as const

type WithdrawalFact = { companyId: string; messageId: string; actorUserId: string } & (
  { kind: 'deadline'; facts: WithdrawalDeadline } | { kind: 'contact'; facts: WithdrawalContact })

/** Sparar uppgiften utan återkallelseprövning. Databasen prövar behörighet, bolag och uppgifter. */
export async function saveCounterpartyFact(input: WithdrawalFact): Promise<void> {
  const { error } = await rpc('gridex_record_ediel_withdrawal_fact_v1', {
    p_company_id: input.companyId, p_message_id: input.messageId, p_kind: input.kind, p_facts: input.facts, p_actor_user_id: input.actorUserId,
  })
  if (error) throw new WithdrawalFactError(FACT_REFUSALS.find(code => error.message === code) ?? 'withdrawal_watch_not_saved')
}

/** Sparar fristen eller kontakten och prövar återkallelsen direkt mot de sparade uppgifterna. */
export async function recordWithdrawalFact(input: WithdrawalFact & { checkedAt?: string }): Promise<WithdrawalWatch> {
  await saveCounterpartyFact(input)
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const watch = await readWithdrawalWatch({ companyId: input.companyId, messageId: input.messageId, checkedAt })
  if (!watch) throw new WithdrawalFactError('withdrawal_watch_not_found')
  await saveReview(input.companyId, watch, checkedAt)
  return watch
}

/** Minutsvepet: öppnar saknade bevakningar och prövar de öppna mot sina frister. */
export async function advanceWithdrawalWatches(input: { now?: string; limit?: number } = {}): Promise<{ opened: number; checked: number; notified: number; failed: number }> {
  const now = input.now ?? new Date().toISOString()
  const limit = Math.min(Math.max(Math.floor(input.limit ?? 100), 1), 500)
  const { data, error } = await rpc('gridex_prepare_ediel_withdrawal_sweep_v1', { p_limit: limit })
  if (error) throw error
  const sweep = record(data)
  if (typeof sweep?.opened !== 'number' || !Array.isArray(sweep.watches)) throw new Error('ediel_withdrawal_sweep_invalid')
  let checked = 0, notified = 0, failed = 0
  for (const row of sweep.watches as Array<{ companyId: string; messageId: string }>) {
    try {
      const watch = await readWithdrawalWatch({ companyId: row.companyId, messageId: row.messageId, checkedAt: now })
      if (!watch) { failed += 1; continue }
      checked += 1
      if (await saveReview(row.companyId, watch, now) === 'notified') notified += 1
    } catch (caught) {
      failed += 1
      console.error('[ediel-withdrawal-watch] review failed', { messageId: row.messageId, error: caught instanceof Error ? caught.message : 'unknown' })
    }
  }
  return { opened: sweep.opened, checked, notified, failed }
}

const REVIEW_TEXT: Readonly<Record<WithdrawalReviewResult['state'], string>> = {
  uncertain: 'Underlaget räcker inte. Registrera avtalsfristen och kontakten med motparten.',
  waiting: 'Avtalsfristen löper fortfarande. Pröva återkallelsen när den har gått ut.',
  not_applicable: 'Meddelandet togs emot i tid. Ingen återkallelse behövs.',
  review_now: 'Fristen har gått ut utan mottagning i tid. Pröva återkallelsen utan dröjsmål. Annars kan meddelandet vara bindande.',
}
export function withdrawalReviewText(review: WithdrawalReviewResult): string {
  const channel = review.channel === 'email' ? ' Återkallelsen görs per e-post.'
    : review.channel === 'prescribed_message' ? ' Återkallelsen görs med det särskilda meddelande som anvisningarna föreskriver.' : ''
  return REVIEW_TEXT[review.state] + channel
}

const FEEDBACK: Readonly<Record<string, string>> = {
  saved: 'Uppgiften är sparad och återkallelsen är prövad.',
  contact_saved: 'Kontakten är sparad.',
  withdrawal_watch_forbidden: 'Du saknar behörighet i bolaget.',
  withdrawal_watch_facts_invalid: 'Uppgiften sparades inte. Kontrollera fälten och tiderna.',
  withdrawal_watch_not_found: 'Det finns ingen bevakning för sändningen.',
  withdrawal_watch_contact_before_attempt: 'Kontakten kan inte ligga före sändningsförsöket.',
}
export function withdrawalFeedback(code: string | null | undefined): string | null {
  if (!code) return null
  return Object.hasOwn(FEEDBACK, code) ? FEEDBACK[code] : 'Uppgiften kunde inte bekräftas. Läs bevakningen innan du försöker igen.'
}
