// S-läge för energidelning (R44.3 rad 128 J10, 145–150 D43.1–D43.6, 298 R21).
// Operativ anropare för profileReview.ts: profilval per datum, granskning med serverns
// oberoende underlag och därefter databasens auktoritativa kommandon
// (supabase/migrations/20261222100000 och 20261222100100). Databasen prövar på nytt
// datumgränsen, bolagets aktiveringsbevis, bolagstillhörighet, kö och livscykel.
// Ingenting här ger sändningsrätt eller åtkomst: canSend/grantAccess förblir false.
import { getRule } from '@/lib/ediel/rules/registry'
import {
  EDIEL_ENERGY_SHARING_CAPABILITY, edielEnergySharingEvidenceOpens, type EdielCapabilityActivation, type EdielEnergySharingEvidence,
} from '@/lib/ediel/core/futureCapabilityPolicy'
import type { CreateEdielOutboxItemInput } from '@/lib/ediel/outbox/createOutboxItem'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { reviewSharingProfile, type SharingProof, type SharingTransaction } from './profileReview'

type Scope = Parameters<typeof reviewSharingProfile>[0]

/** Första dag (svensk tid) då registret anger S19/Z13S–Z18S på tråden (P 27.A r1,
 * PRODAT-ENERGIDELNING-FORMAGA). */
export const S_MODE_WIRE_EFFECTIVE_FROM: string = (() => {
  const period = getRule('PRODAT-ENERGIDELNING-FORMAGA').perioder
    .find(candidate => (candidate.params.varianter as readonly string[] | undefined)?.includes('Z13S'))
  if (!period?.giltigFran) throw new Error('ediel_smode_effective_date_unknown')
  return period.giltigFran
})()

/**
 * Två källor styr olika saker: EDIEL_ENERGY_SHARING_CAPABILITY.effectiveFrom (P 26.A §2.3
 * s. 35, lagens energidelning) gäller förmågan som sådan; registret (P 27.A r1) gäller
 * S-profilerna på tråden. S-läget kräver båda, alltså den senare dagen.
 */
export const S_MODE_EFFECTIVE_FROM: string = [S_MODE_WIRE_EFFECTIVE_FROM, EDIEL_ENERGY_SHARING_CAPABILITY.effectiveFrom].sort().at(-1)!

/** Sant från 00:00 svensk lokal tid den dag S-läget träder i kraft. */
export function sModeEffectiveAt(at: string | Date): boolean {
  return stockholmDateForInstant(at) >= S_MODE_EFFECTIVE_FROM
}

/** Z13S och Z18S lämnas och sänds från den 1 april 2027 00:00 normaltid (UTC+1), som tiderna i meddelandet. Databasen har samma gräns. */
export function sModeSendOpenAt(at: string | Date): boolean {
  return new Date(at).getTime() >= Date.parse(`${S_MODE_EFFECTIVE_FROM}T00:00:00+01:00`)
}

export type SharingPurpose = 'data_sharing' | 'history' | 'energy_sharing'
type Code = 'Z13' | 'Z14' | 'Z15' | 'Z18'

/**
 * Operativt profilval. Historik är alltid VH/S18 och datadelning V/S17. Energidelning
 * finns bara från ikraftträdandet (S/S19); före det finns ingen profil (null).
 * Ett datum ensamt aktiverar aldrig sändning – se sModeCapabilityActivation.
 */
export function selectSharingProfile(code: Code, at: string | Date, purpose: SharingPurpose):
  { profile: SharingTransaction['profile'], transactionType: 'S17' | 'S18' | 'S19' } | null {
  if (purpose === 'history') {
    return code === 'Z13' || code === 'Z14' ? { profile: `${code}VH`, transactionType: 'S18' } : null
  }
  if (purpose === 'data_sharing') return { profile: `${code}V`, transactionType: 'S17' }
  return sModeEffectiveAt(at) ? { profile: `${code}S`, transactionType: 'S19' } : null
}

/** Rad ur public.ediel_energy_sharing_s_activations (to_jsonb). */
export type SModeActivationRow = {
  id: string, company_id: string, environment: string, revoked_at: string | null, effective_from: string, dgi_ediel_id: string,
  role: string, purpose: string, quarter_metering_ref: string | null, tested_families: readonly string[], tested_messages: readonly string[],
  edition: 'P26' | 'P27', tested_association_code: string,
}

export function energySharingEvidenceFromRow(row: SModeActivationRow): EdielEnergySharingEvidence {
  return Object.freeze({
    activationId: row.id, companyId: row.company_id, environment: row.environment, role: row.role, purpose: row.purpose,
    quarterMeteringVerified: typeof row.quarter_metering_ref === 'string' && row.quarter_metering_ref.trim().length > 0,
    testedFamilies: Object.freeze([...(row.tested_families ?? [])]), testedMessages: Object.freeze([...(row.tested_messages ?? [])]),
    testedAssociationCode: row.tested_association_code,
    effectiveFrom: row.effective_from, revoked: row.revoked_at !== null,
  })
}

type ActivationScope = { companyId: string, environment: string }

/** S-lägets aktivering för förmågespärren: bara bolagets eget P27-bevis från ikraftträdandet.
 * Spärren prövar därutöver bolag, miljö, roll, ändamål, kvart, prov, version och dag. */
export function sModeCapabilityActivation(row: SModeActivationRow | null, at: string | Date, scope: ActivationScope): EdielCapabilityActivation {
  return {
    dgiRoleVerified: Boolean(row && row.revoked_at === null && row.edition === 'P27' && sModeEffectiveAt(at)),
    companyId: scope.companyId, environment: scope.environment,
    evidence: row ? energySharingEvidenceFromRow(row) : null,
  }
}

/**
 * Läser bolagets egna lagrade bevis och väljer det som öppnar spärren vid tidpunkten
 * (utgåva P26 januari–mars, P27 från april). Inget bevis, annat bolag eller fel version:
 * dgiRoleVerified=false och spärren förblir stängd.
 */
export async function loadEdielCapabilityActivation(rpc: SModeRpc, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', at: string | Date,
}): Promise<EdielCapabilityActivation> {
  const rows = await call(rpc, 'gridex_ediel_energy_sharing_activation_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
  }) as unknown as SModeActivationRow[] | null
  const day = stockholmDateForInstant(input.at)
  const scope = { companyId: input.companyId, environment: input.environment }
  for (const row of rows ?? []) {
    const activation = { dgiRoleVerified: true, ...scope, evidence: energySharingEvidenceFromRow(row) }
    if (edielEnergySharingEvidenceOpens(activation, day)) return activation
  }
  return { dgiRoleVerified: false, ...scope, evidence: null }
}

export type SModeRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown, error: { message: string } | null }>
type Command = { companyId: string, actorUserId: string, environment: 'test' | 'production', scope: Scope, tx: SharingTransaction, proof: SharingProof | null }

function wireFields(tx: SharingTransaction): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(tx.fields)) {
    // Endast numrerade fält går till registret; elanvändarens identitet binds via ärendet.
    if (/^[0-9]{3}$/.test(key) && typeof value === 'string') out[key] = value
  }
  return out
}

async function call(rpc: SModeRpc, fn: string, args: Record<string, unknown>) {
  const { data, error } = await rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as Record<string, unknown>
}

function guard(input: Command, profiles: readonly string[]) {
  if (!profiles.includes(input.tx.profile)) throw new Error('ediel_smode_profile_not_s')
  if (!sModeEffectiveAt(input.tx.at)) throw new Error('ediel_smode_before_effective_date')
  if (input.scope.tenant !== input.companyId) throw new Error('ediel_smode_scope_mismatch')
}

/** Z13S från ett bekräftat delningsuppdrag till beständig köpost (D43.1, R21, J10). */
export async function prepareSModeRequest(rpc: SModeRpc, input: Command & { caseId: string }) {
  guard(input, ['Z13S'])
  const review = reviewSharingProfile(input.scope, input.tx, input.proof)
  // Retroaktiv F302 (Sak.S07) lagras som spärrad post för separat prövning; annan avvikelse stoppas.
  if (review.status !== 'continue_checks' && review.reason !== 'Sak.S07') return { result: 'investigate' as const, review }
  const data = await call(rpc, 'gridex_ediel_smode_prepare_z13s_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_case_id: input.caseId, p_fields: wireFields(input.tx),
  })
  return { result: 'recorded' as const, review, data }
}

/** Inkommande Z14S/Z14N/Z15S (D43.2–D43.4). Granskarens utredning stoppar före databasen. */
export async function recordSModeResponse(rpc: SModeRpc, input: Command & { sourceReference: string }) {
  guard(input, ['Z14S', 'Z14N', 'Z15S'])
  const review = reviewSharingProfile(input.scope, input.tx, input.proof)
  if (review.status === 'investigate') {
    // Utredningen sparas beständigt så att svaret inte kan försvinna.
    const data = await call(rpc, 'gridex_ediel_smode_record_review_hold_v1', {
      p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
      p_profile: input.tx.profile, p_source_reference: input.sourceReference, p_fields: wireFields(input.tx),
      p_review_reason: review.reason,
    })
    return { result: 'investigate' as const, review, data }
  }
  const data = await call(rpc, 'gridex_ediel_smode_record_response_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_profile: input.tx.profile, p_source_reference: input.sourceReference, p_fields: wireFields(input.tx),
  })
  return { result: 'recorded' as const, review, data }
}

/** Utgående Z18S (D43.5): bara bevakning, aldrig sändningsrätt. */
export async function prepareSModeEnd(rpc: SModeRpc, input: Command) {
  guard(input, ['Z18S'])
  const review = reviewSharingProfile(input.scope, input.tx, input.proof)
  if (review.status !== 'continue_checks' || review.monitorEnd !== true) return { result: 'investigate' as const, review }
  const data = await call(rpc, 'gridex_ediel_smode_prepare_z18s_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_fields: wireFields(input.tx),
  })
  return { result: 'recorded' as const, review, data }
}

export type SModeOutboxDeps = {
  rpc: SModeRpc
  now: () => Date
  loadMessage: (id: string, companyId: string) => Promise<EdielMessageRow | null>
  createOutboxItem: (input: CreateEdielOutboxItemInput) => Promise<Record<string, unknown> | null>
  /** Befintlig förmågespärr; utbytbar endast i prov. */
  capabilityGate?: typeof resolveCanonicalEdielPolicy
  /** Befintlig sändningskontroll på det renderade meddelandet (assertRegistryRulebookAllowsSend).
   * Krävs i produktion och körs före reservationen; saknas den stängs produktionen. */
  renderedSendCheck?: (message: EdielMessageRow) => Promise<unknown>
}

/** Produktionsberoenden: tjänsteklient, befintlig meddelandeläsning och befintlig utkorg. */
export async function defaultSModeOutboxDeps(): Promise<SModeOutboxDeps> {
  const [{ supabaseService }, { getEdielMessageById }, { createOutboxItem }, { assertRegistryRulebookAllowsSend }] = await Promise.all([
    import('@/lib/supabase/service'), import('@/lib/ediel/db'), import('@/lib/ediel/outbox/createOutboxItem'),
    import('@/lib/ediel/rulebook/sendGuards'),
  ])
  return {
    rpc: async (fn, args) => {
      const { data, error } = await supabaseService.rpc(fn, args)
      return { data, error: error ? { message: error.message } : null }
    },
    now: () => new Date(),
    loadMessage: async (id, companyId) => (await getEdielMessageById(id, { companyId })) ?? null,
    createOutboxItem,
    renderedSendCheck: message => assertRegistryRulebookAllowsSend(message),
  }
}

/** Produktion: F321/F323 och övriga trådbestämda D-villkor avgörs bara på det renderade
 * meddelandet. Den befintliga sändningskontrollen prövas därför före reservationen. */
async function assertRenderedSendAllowed(deps: SModeOutboxDeps, message: EdielMessageRow, environment: 'test' | 'production') {
  if (environment !== 'production') return
  if (!deps.renderedSendCheck) throw new Error('ediel_smode_rendered_send_check_missing')
  await deps.renderedSendCheck(message)
}

/**
 * Köpost → befintlig Ediel-utkorg. Avvisas före 2027-04-01 00:00 UTC+1, utan
 * bolagets aktiveringsbevis (databasen) och när förmågespärren inte godkänner. Databasens
 * reservation prövar 21-dagarsregeln och F302 på nytt och kan hålla posten (result 'held'). Utkorgens
 * lock_key är köpostens queue_key, så ett omförsök skapar aldrig en andra post.
 * Ingen sändning sker här; transporten tar över från utkorgen.
 */
export async function handOffSModeRequestToOutbox(deps: SModeOutboxDeps, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', requestId: string, preparedMessageId: string
}) {
  const now = deps.now()
  if (!sModeSendOpenAt(now)) throw new Error('ediel_smode_before_effective_date')
  const message = await deps.loadMessage(input.preparedMessageId, input.companyId)
  if (!message || message.company_id !== input.companyId || message.environment !== input.environment
    || message.direction !== 'outbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z13') {
    throw new Error('ediel_smode_outbox_message_invalid')
  }
  await assertRenderedSendAllowed(deps, message, input.environment)
  const base = { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment, p_request_id: input.requestId }
  const claimed = await call(deps.rpc, 'gridex_ediel_smode_outbox_claim_v1', { ...base, p_message_id: input.preparedMessageId })
  const request = claimed.request as Record<string, unknown>
  if (claimed.result === 'existing') return { result: 'existing' as const, request }
  // Sändningsreservationen höll posten (21-dagarsregeln eller retroaktiv F302): ingen utkorgsrad.
  if (claimed.result === 'held') return { result: 'held' as const, request }
  const activation = claimed.activation as SModeActivationRow
  ;(deps.capabilityGate ?? resolveCanonicalEdielPolicy)({
    family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate: stockholmDateForInstant(now),
    requestedCapability: 'energy_sharing', subtypeOrReasonCode: 'S19', applicationReference: resolveApplicationReferenceForProcess('metering_permission'),
    capabilityActivation: sModeCapabilityActivation(activation, now, { companyId: input.companyId, environment: input.environment }),
    // Samma läge som den befintliga PRODAT-renderaren (renderProdat): produktion = send, prov = catalog_evidence.
    // Trådbestämda D-villkor (F321/F323) prövades ovan på det renderade meddelandet före reservationen.
    mode: input.environment === 'production' ? 'send' : 'catalog_evidence',
  })
  const outbox = await deps.createOutboxItem({
    actorUserId: input.actorUserId, message, status: 'queued', priority: 50, lockKey: String(request.queue_key),
    payload: { sModeRequestId: request.id, sModeQueueKey: request.queue_key },
  })
  if (typeof outbox?.id !== 'string') throw new Error('ediel_smode_outbox_item_missing')
  const confirmed = await call(deps.rpc, 'gridex_ediel_smode_outbox_confirm_v1', { ...base, p_outbox_id: outbox.id })
  return { result: confirmed.result as 'sent' | 'existing', request: confirmed.request as Record<string, unknown>, outbox }
}

/**
 * Eget Z18S-avslut → befintlig Ediel-utkorg (D43.5). Samma spärrar som Z13S: datumgräns,
 * bolagets aktiveringsbevis i databasen och den befintliga förmågespärren. Utkorgens lock_key
 * är avslutets end_queue_key, så ett omförsök skapar aldrig en andra post. Bevakningen av
 * uteblivet Z15S-svar ligger kvar i databasen (gridex_ediel_smode_overdue_end_monitors_v1).
 */
export async function handOffSModeEndToOutbox(deps: SModeOutboxDeps, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', relationId: string, preparedMessageId: string
}) {
  const now = deps.now()
  if (!sModeSendOpenAt(now)) throw new Error('ediel_smode_before_effective_date')
  const message = await deps.loadMessage(input.preparedMessageId, input.companyId)
  if (!message || message.company_id !== input.companyId || message.environment !== input.environment
    || message.direction !== 'outbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z18') {
    throw new Error('ediel_smode_outbox_message_invalid')
  }
  await assertRenderedSendAllowed(deps, message, input.environment)
  const base = { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment, p_relation_id: input.relationId }
  const claimed = await call(deps.rpc, 'gridex_ediel_smode_z18s_outbox_claim_v1', { ...base, p_message_id: input.preparedMessageId })
  const relation = claimed.relation as Record<string, unknown>
  if (claimed.result === 'existing') return { result: 'existing' as const, relation }
  ;(deps.capabilityGate ?? resolveCanonicalEdielPolicy)({
    family: 'PRODAT', messageCode: 'Z18', direction: 'outbound', referenceDate: stockholmDateForInstant(now),
    requestedCapability: 'energy_sharing', subtypeOrReasonCode: 'S19', applicationReference: resolveApplicationReferenceForProcess('metering_permission'),
    capabilityActivation: sModeCapabilityActivation(claimed.activation as SModeActivationRow, now, { companyId: input.companyId, environment: input.environment }),
    mode: input.environment === 'production' ? 'send' : 'catalog_evidence',
  })
  const outbox = await deps.createOutboxItem({
    actorUserId: input.actorUserId, message, status: 'queued', priority: 50, lockKey: String(relation.end_queue_key),
    payload: { sModeRelationId: relation.id, sModeEndQueueKey: relation.end_queue_key },
  })
  if (typeof outbox?.id !== 'string') throw new Error('ediel_smode_outbox_item_missing')
  const confirmed = await call(deps.rpc, 'gridex_ediel_smode_z18s_outbox_confirm_v1', { ...base, p_outbox_id: outbox.id })
  return { result: confirmed.result as 'sent' | 'existing', relation: confirmed.relation as Record<string, unknown>, outbox }
}

/**
 * Handläggarens beslut om en bakåtdaterad Z13S (D43.6, Sak.S07). Källan kräver särskild
 * utredning och ett uttryckligt besked för den berörda starten men anger ingen gräns; beslutet
 * ändrar varken fält eller undertyp. Godkänt: posten prövas mot 21-dagarsregeln och blir
 * 'ready' eller hålls; avslag: posten skickas aldrig ('withdrawn'). Databasen avgör.
 */
export async function decideSModeRetroactive(rpc: SModeRpc, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', requestId: string,
  decision: 'approved' | 'rejected', decisionRef: string,
}) {
  if (!input.decisionRef.trim()) throw new Error('ediel_smode_invalid_command')
  return call(rpc, 'gridex_ediel_smode_decide_retroactive_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_request_id: input.requestId, p_decision: input.decision, p_decision_ref: input.decisionRef,
  })
}

/**
 * En persons beslut om en Z13S som hålls av 21-dagarsregeln (H s. 202 §11.3.4–6, Svk18).
 * 'release' bortser bara från tidigare Z13 vars svar ännu inte kommit; ett avslag (aktivt eller
 * passivt) inom perioden håller posten ändå. 'withdraw' drar tillbaka posten. Databasen avgör.
 */
export async function decideSModeRepeatHold(rpc: SModeRpc, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', requestId: string,
  decision: 'release' | 'withdraw', decisionRef: string,
}) {
  if (!input.decisionRef.trim()) throw new Error('ediel_smode_invalid_command')
  return call(rpc, 'gridex_ediel_smode_decide_repeat_hold_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_request_id: input.requestId, p_decision: input.decision, p_decision_ref: input.decisionRef,
  })
}
