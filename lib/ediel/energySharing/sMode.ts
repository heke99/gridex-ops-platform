// S-läge för energidelning (R44.3 rad 128 J10, 145–150 D43.1–D43.6, 298 R21).
// Operativ anropare för profileReview.ts: profilval per datum, granskning med serverns
// oberoende underlag och därefter databasens auktoritativa kommandon
// (supabase/migrations/20261222100000 och 20261222100100). Databasen prövar på nytt
// datumgränsen, bolagets aktiveringsbevis, bolagstillhörighet, kö och livscykel.
// Ingenting här ger sändningsrätt eller åtkomst: canSend/grantAccess förblir false.
import { getRule } from '@/lib/ediel/rules/registry'
import type { EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { reviewSharingProfile, type SharingProof, type SharingTransaction } from './profileReview'

type Scope = Parameters<typeof reviewSharingProfile>[0]

/** Första dag (svensk tid) då registret anger S19/Z13S–Z18S (P 27.A r1). */
export const S_MODE_EFFECTIVE_FROM: string = (() => {
  const period = getRule('PRODAT-ENERGIDELNING-FORMAGA').perioder
    .find(candidate => (candidate.params.varianter as readonly string[] | undefined)?.includes('Z13S'))
  if (!period?.giltigFran) throw new Error('ediel_smode_effective_date_unknown')
  return period.giltigFran
})()

/** Sant från 00:00 svensk lokal tid den dag S-läget träder i kraft. */
export function sModeEffectiveAt(at: string | Date): boolean {
  return stockholmDateForInstant(at) >= S_MODE_EFFECTIVE_FROM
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

export type SModeActivationRow = { revoked_at: string | null, effective_from: string, dgi_ediel_id: string }

/** Förmågans aktivering (futureCapabilityPolicy) får DGI-rollen endast från ett gällande,
 * ej återkallat aktiveringsbevis på eller efter ikraftträdandet. */
export function sModeCapabilityActivation(row: SModeActivationRow | null, at: string | Date): EdielCapabilityActivation {
  const day = stockholmDateForInstant(at)
  return { dgiRoleVerified: Boolean(row && row.revoked_at === null && sModeEffectiveAt(at) && row.effective_from <= day) }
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
  if (review.status === 'investigate') return { result: 'investigate' as const, review }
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
