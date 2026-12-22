// Anmälan av leverantörens uppsägning till systemansvarig samma dag (G2-UPPSAGNING-2027;
// elmarknadslagen 12 kap. 12 §, Svk37; R44.3 J03, T26, B.Q28). Bara leverantörens egen
// uppsägning av ett uttagsavtal startar kravet; kundens uppsägning, avslut och slutdag gör
// det inte. Fristen kommer ur regelregistret (UPPSAGNING-ANMALAN-FRIST) med den faktiska
// uppsägningstiden som ankare; registreringstiden sparas separat. Händelse och uppgift
// skrivs atomiskt i databasen. Uppgiften skapas direkt brådskande och eskalerad eftersom
// ingen mottagningsväg är verifierad. Kanal (ägarbeslut 2026-12-21): Ediel är standard; en
// annan kanal godtas bara när en plattformsadministratör godkänt den för just den
// systemansvariga och godkännandet gällde vid anmälningstiden. Kvittot kräver
// systemansvarigs Ediel-ID som mottagare och avvisar interna köbesked.
// Ingen Ediel-sändning sker och ingen Z-kod (inte Z08H) väljs.
// C01/C05: uppsägningen kräver den omständighet den grundas på och en aktuell prövning av
// den (klagomål och tvistlösning); se complaintBlock.ts för källa och ordalydelse.
import { evaluateRule } from '@/lib/ediel/rules/registry'
import { supabaseService } from '@/lib/supabase/service'
import type { CustomerContractEventRow } from './types'

export const GRID_TERMINATION_NOTICE_TASK_TYPE = 'grid_termination_notice'
export const GRID_TERMINATION_NOTICE_RULE = 'UPPSAGNING-ANMALAN-FRIST' as const
export const SUPPLIER_TERMINATION_WITHDRAWAL_EVENT = 'supplier_termination_withdrawal' as const
/** Standardkanalen för anmälan till systemansvarig. */
export const EDIEL_TERMINATION_NOTICE_CHANNEL = 'ediel' as const
/** Typer av alternativ kanal som kan godkännas för en enskild systemansvarig. */
export const TERMINATION_NOTICE_CHANNEL_TYPES = ['email', 'portal', 'other'] as const
export type TerminationNoticeChannelType = (typeof TERMINATION_NOTICE_CHANNEL_TYPES)[number]
export type TerminationNoticeChannel = {
  id: string
  grid_owner_id: string
  channel_type: TerminationNoticeChannelType
  address: string
  evidence_reference: string
  approved_by: string
  approved_at: string
  revoked_by: string | null
  revoked_at: string | null
}
/** Avtalshändelser som startar anmälan till systemansvarig (T26). */
export const GRID_TERMINATION_NOTICE_EVENTS = [SUPPLIER_TERMINATION_WITHDRAWAL_EVENT] as const
export type GridTerminationNoticeEvent = (typeof GRID_TERMINATION_NOTICE_EVENTS)[number]

export type GridTerminationNoticePlan = {
  dueAt: string
  ruleId: typeof GRID_TERMINATION_NOTICE_RULE
  editionHash: string
  periodFrom: string
  lage: 'logg' | 'aktiv' | 'manuell'
}

export function isGridTerminationNoticeEvent(value: unknown): value is GridTerminationNoticeEvent {
  return typeof value === 'string' && (GRID_TERMINATION_NOTICE_EVENTS as readonly string[]).includes(value)
}

function notValid(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith(`ediel_rule_not_valid:${GRID_TERMINATION_NOTICE_RULE}:`)
}

// En faktisk tidpunkt med klockslag och tidszon; ett datum ensamt räcker inte.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/

function instantOrNull(value: unknown): string | null {
  return typeof value === 'string' && INSTANT.test(value) && Number.isFinite(Date.parse(value)) ? value : null
}

/**
 * Fristen för en uppsägning som leverantören gjorde vid `terminatedAt`. null när
 * lagkravet inte gäller den dagen (före svensk midnatt 2027-01-01).
 */
export function planGridTerminationNotice(terminatedAt: string | Date): GridTerminationNoticePlan | null {
  let result: ReturnType<typeof evaluateRule>
  try {
    result = evaluateRule(GRID_TERMINATION_NOTICE_RULE, { anmaldAt: null, kontrolleradAt: null }, terminatedAt)
  } catch (error) {
    if (notValid(error)) return null
    throw error
  }
  const dueAt = result.utfall.detalj?.fristTill
  if (!dueAt || !result.period.giltigFran) throw new Error('grid_termination_notice_deadline_missing')
  return { dueAt, ruleId: GRID_TERMINATION_NOTICE_RULE, editionHash: result.editionHash, periodFrom: result.period.giltigFran, lage: result.period.lage }
}

/** Bevakningens utfall för en anmälan, räknat från uppsägningen: pass, fail eller pending. */
export function evaluateGridTerminationNotice(input: { terminatedAt: string; notifiedAt: string | null; checkedAt: string }) {
  return evaluateRule(GRID_TERMINATION_NOTICE_RULE, { anmaldAt: input.notifiedAt, kontrolleradAt: input.checkedAt }, input.terminatedAt)
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type SupplierTerminationRegistration = {
  result: 'created' | 'existing' | 'not_applicable'
  event: CustomerContractEventRow
  taskId: string | null
}

/**
 * Registrerar leverantörens uppsägning av ett uttagsavtal och, från 2027-01-01,
 * uppgiften att anmäla den till systemansvarig. Databasen kräver uttagsavtal och
 * mätpunkt i samma bolag och kopierar mätpunkt och systemansvarig till uppgiften.
 * Idempotent per avtal; en annan uppsägningstid för samma avtal avvisas.
 */
export async function registerSupplierTerminationWithdrawal(input: {
  companyId: string
  customerContractId: string
  customerId: string
  terminatedAt: string
  registeredAt?: string
  supplyEndOn?: string | null
  note?: string | null
  /**
   * C01/C05: den omständighet som uppsägningen grundas på (ellagen 9 kap. 23 c §,
   * elmarknadslagen 12 kap. 25 §). Databasen kräver en prövning av just den.
   */
  ground: string
  actorUserId: string | null
}): Promise<SupplierTerminationRegistration> {
  if (!input.companyId) throw new Error('supplier_termination_company_required')
  const ground = typeof input.ground === 'string' ? input.ground.trim() : ''
  if (!ground || ground.length > 64) throw new Error('supplier_termination_ground_required')
  const terminatedAt = instantOrNull(input.terminatedAt)
  if (!terminatedAt) throw new Error('supplier_termination_time_required')
  const registeredAt = input.registeredAt ?? new Date().toISOString()
  if (!instantOrNull(registeredAt)) throw new Error('supplier_termination_invalid_registration_time')
  if (Date.parse(terminatedAt) > Date.parse(registeredAt)) throw new Error('supplier_termination_after_registration')
  const plan = planGridTerminationNotice(terminatedAt)
  const { data, error } = await rpc('gridex_record_supplier_termination_withdrawal_v2', {
    p_company_id: input.companyId,
    p_customer_contract_id: input.customerContractId,
    p_customer_id: input.customerId,
    p_terminated_at: terminatedAt,
    p_registered_at: registeredAt,
    p_due_at: plan?.dueAt ?? null,
    p_rule_id: plan?.ruleId ?? null,
    p_edition_hash: plan?.editionHash ?? null,
    p_period_from: plan?.periodFrom ?? null,
    p_period_mode: plan?.lage ?? null,
    p_supply_end_on: input.supplyEndOn ?? null,
    p_note: input.note ?? null,
    p_ground: ground,
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(`supplier_termination_failed:${error.message ?? 'okänt fel'}`)
  const row = (data ?? {}) as { result?: unknown; event?: CustomerContractEventRow; taskId?: string | null }
  if (!row.event?.id || !['created', 'existing', 'not_applicable'].includes(String(row.result))) {
    throw new Error('supplier_termination_unexpected_result')
  }
  return { result: row.result as SupplierTerminationRegistration['result'], event: row.event, taskId: row.taskId ?? null }
}

/**
 * Registrerar kvittot för anmälan: mottagare (systemansvarigs Ediel-ID), kanal,
 * referens och tidpunkt. `channel` är 'ediel' eller id för en godkänd kanal. Databasen
 * prövar mottagaren mot uppgiftens systemansvariga, kanalen mot godkännandena för just
 * den systemansvariga vid anmälningstiden, anmälningstiden mot uppsägningstiden och
 * avvisar interna köbesked.
 */
export async function completeGridTerminationNotice(input: {
  companyId: string
  taskId: string
  notifiedAt: string
  channel: typeof EDIEL_TERMINATION_NOTICE_CHANNEL | string
  receiptReference: string
  recipientEdielId: string
  actorUserId: string | null
  recordedAt: string
}): Promise<{ taskId: string; contractId: string | null; onTime: boolean }> {
  if (!input.companyId) throw new Error('grid_termination_notice_company_required')
  const { data, error } = await rpc('gridex_complete_termination_grid_notice_v2', {
    p_company_id: input.companyId,
    p_task_id: input.taskId,
    p_notified_at: input.notifiedAt,
    p_channel: input.channel,
    p_receipt_reference: input.receiptReference,
    p_recipient_ediel_id: input.recipientEdielId,
    p_actor_user_id: input.actorUserId,
    p_recorded_at: input.recordedAt,
  })
  if (error) throw new Error(`grid_termination_notice_receipt_failed:${error.message ?? 'okänt fel'}`)
  const row = (data ?? {}) as { taskId?: string; contractId?: string | null; onTime?: boolean }
  if (!row.taskId) throw new Error('grid_termination_notice_receipt_unexpected_result')
  return { taskId: row.taskId, contractId: row.contractId ?? null, onTime: row.onTime === true }
}

/**
 * Godkänner en alternativ kanal för en enskild systemansvarig. Bara en
 * plattformsadministratör (prövas i databasen mot `actorUserId`) får godkänna;
 * godkännandets tid sätts av databasen. Ett befintligt gällande godkännande återanvänds.
 */
export async function approveGridOwnerTerminationNoticeChannel(input: {
  gridOwnerId: string
  channelType: TerminationNoticeChannelType
  address: string
  evidenceReference: string
  actorUserId: string
}): Promise<{ result: 'created' | 'existing'; channel: TerminationNoticeChannel }> {
  const { data, error } = await rpc('gridex_approve_grid_owner_termination_notice_channel_v1', {
    p_grid_owner_id: input.gridOwnerId,
    p_channel_type: input.channelType,
    p_address: input.address,
    p_evidence_reference: input.evidenceReference,
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(`termination_notice_channel_approval_failed:${error.message ?? 'okänt fel'}`)
  const row = (data ?? {}) as { result?: unknown; channel?: TerminationNoticeChannel }
  if (!row.channel?.id || (row.result !== 'created' && row.result !== 'existing')) {
    throw new Error('termination_notice_channel_approval_unexpected_result')
  }
  return { result: row.result, channel: row.channel }
}

/** Återkallar ett godkännande från och med nu; tidigare anmälningar påverkas inte. */
export async function revokeGridOwnerTerminationNoticeChannel(input: {
  gridOwnerId: string
  channelId: string
  actorUserId: string
}): Promise<TerminationNoticeChannel> {
  const { data, error } = await rpc('gridex_revoke_grid_owner_termination_notice_channel_v1', {
    p_grid_owner_id: input.gridOwnerId,
    p_channel_id: input.channelId,
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(`termination_notice_channel_revoke_failed:${error.message ?? 'okänt fel'}`)
  const row = (data ?? null) as TerminationNoticeChannel | null
  if (!row?.id) throw new Error('termination_notice_channel_revoke_unexpected_result')
  return row
}

/**
 * Gällande godkända kanaler för de systemansvariga som anroparens egna uppgifter pekar
 * på. Läses serverside; anroparen ska bara skicka nätägare ur uppgifter som redan lästs
 * med användarens behörighet i valt bolag.
 */
export async function listTerminationNoticeChannels(gridOwnerIds: readonly string[]): Promise<TerminationNoticeChannel[]> {
  const ids = [...new Set(gridOwnerIds.filter((id) => typeof id === 'string' && id))]
  if (!ids.length) return []
  const { data, error } = await supabaseService
    .from('grid_owner_termination_notice_channels')
    .select('id,grid_owner_id,channel_type,address,evidence_reference,approved_by,approved_at,revoked_by,revoked_at')
    .in('grid_owner_id', ids)
    .is('revoked_at', null)
    .order('approved_at', { ascending: true })
    .limit(500)
  if (error) throw new Error(`termination_notice_channels_read_failed:${error.message}`)
  return (data ?? []) as TerminationNoticeChannel[]
}

/**
 * Bevakningen: öppna anmälningar vars frist passerat enligt regeln markeras som
 * försenade. Läser bara uppgifter av egen typ; varje uppdatering kräver bolaget.
 * Fristen räknas från ankaret (uppsägningstiden); äldre uppgifter bär registreringstiden.
 */
export async function watchGridTerminationNotices(input: { checkedAt: string; limit?: number }) {
  const counts = { scanned: 0, overdue: 0, failed: 0 }
  const { data, error } = await supabaseService
    .from('customer_operation_tasks')
    .select('id,company_id,status,due_at,metadata')
    .eq('task_type', GRID_TERMINATION_NOTICE_TASK_TYPE)
    .in('status', ['open', 'in_progress'])
    .lt('due_at', input.checkedAt)
    // Eskalerade uppgifter är fortfarande öppna och får inte fylla nästa körnings urval.
    .or('metadata->>overdue.is.null,metadata->>overdue.eq.false')
    .order('due_at', { ascending: true })
    .limit(input.limit ?? 200)
  if (error) throw new Error(`grid_termination_notice_watch_failed:${error.message}`)
  for (const row of (data ?? []) as Array<{ id: string; company_id: string | null; metadata: Record<string, unknown> | null }>) {
    counts.scanned += 1
    const anchorAt = typeof row.metadata?.anchorAt === 'string' ? row.metadata.anchorAt
      : typeof row.metadata?.registeredAt === 'string' ? row.metadata.registeredAt : null
    if (!row.company_id || !anchorAt) {
      counts.failed += 1
      continue
    }
    const result = evaluateGridTerminationNotice({ terminatedAt: anchorAt, notifiedAt: null, checkedAt: input.checkedAt })
    if (result.utfall.status !== 'fail') continue
    const marked = await rpc('gridex_mark_termination_grid_notice_overdue_v1', {
      p_company_id: row.company_id, p_task_id: row.id, p_checked_at: input.checkedAt, p_edition_hash: result.editionHash,
    })
    if (marked.error) counts.failed += 1
    else if (marked.data === true) counts.overdue += 1
  }
  return counts
}
