// Lagring av interna regelprövningar (supabase/migrations/20270120540300).
// Anroparen läser underlaget ur databasen och kör prövningsfunktionen; här sparas underlagets
// referenser, utfallet och regelutgåvan. Samma prövning två gånger ändrar ingenting.
import { activeRuleEdition, ruleManifests, type RuleEdition } from '@/lib/ediel/rulebook/r443'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

/** Så sparas en utgåva i rule_edition: namnet och början av manifestets SHA-256. */
export const ruleEditionReference = (edition: RuleEdition) => `${edition}:${ruleManifests[edition].slice(0, 16)}`
/** Den aktiva utgåvan. Databasen ger den bara till nya prövningar; en befintlig behåller sin. */
export const RULE_REVIEW_EDITION = ruleEditionReference(activeRuleEdition)

export type RuleReviewStatus = 'watch' | 'action_required' | 'observed' | 'late'
export type RuleReviewRecord = {
  environment: 'test' | 'production'
  ruleId: string
  subjectType: string
  subjectKey: string
  meteringPointId?: string | null
  status: RuleReviewStatus
  dueOn?: string | null
  dueAt?: string | null
  /** Utgåvan som beräknade utfallet. Databasen kontrollerar den under radens lås. */
  evaluatedEdition?: string
  inputRefs: Record<string, unknown>
  outcome: Record<string, unknown>
  /** Uppgifter som aldrig får ändras, t.ex. begärt startdatum. Skickas med vid varje prövning. */
  lockedFacts?: Record<string, unknown>
  responsibleUserId?: string | null
}
export type RuleReviewReceipt = { result: 'created' | 'changed' | 'unchanged', id: string, status: RuleReviewStatus | 'resolved' }

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown, error: { code?: string, message?: string } | null }>
// Funktionerna är nyare än de genererade databastyperna och validerar sina argument själva.
export const reviewRpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

export async function recordRuleReview(companyId: string, actorUserId: string | null, review: RuleReviewRecord): Promise<RuleReviewReceipt> {
  const { data, error } = await reviewRpc('gridex_ediel_rule_review_record_v1', {
    p_company_id: companyId, p_actor_user_id: actorUserId, p_review: { ...review, ruleEdition: RULE_REVIEW_EDITION },
  })
  if (error) throw error
  const receipt = data as RuleReviewReceipt | null
  if (!receipt?.id || !['created', 'changed', 'unchanged'].includes(receipt.result)) throw new Error('ediel_rule_review_result_invalid')
  return receipt
}

export type RuleReviewAction =
  | { action: 'assign', input: { responsibleUserId: string } }
  | { action: 'document', input: { documentation: Record<string, unknown> } }
  | { action: 'resolve', input: { note: string, reference: string | null } }

/** En behörig persons åtgärd. Databasen kontrollerar behörigheten och bolaget igen. */
export async function actOnRuleReview(companyId: string, actorUserId: string, reviewId: string, action: RuleReviewAction) {
  const { data, error } = await reviewRpc('gridex_ediel_rule_review_act_v1', {
    p_company_id: companyId, p_actor_user_id: actorUserId, p_review_id: reviewId, p_action: action.action, p_input: action.input,
  })
  if (error) throw error
  return data as { result: 'assigned' | 'documented' | 'resolved' | 'unchanged', id: string, status: string }
}

export type OpenRuleReview = {
  id: string, company_id: string, environment: 'test' | 'production', rule_id: string, subject_type: string, subject_key: string
  metering_point_id: string | null, status: string, input_refs: Record<string, unknown>, outcome: Record<string, unknown>
  rule_edition: string, documentation: Record<string, unknown>, locked_facts: Record<string, unknown>, responsible_user_id: string | null
}

/** Öppna prövningar för schemalagd omprövning, äldst prövad först. */
export async function openRuleReviews(ruleIds: readonly string[], subjectTypes: readonly string[], limit: number, companyId: string | null = null): Promise<OpenRuleReview[]> {
  const { data, error } = await reviewRpc('gridex_ediel_rule_review_open_v1', { p_rule_ids: ruleIds, p_subject_types: subjectTypes, p_limit: limit,
    p_company_id: companyId })
  if (error) throw error
  return (data ?? []) as OpenRuleReview[]
}

/** En prövning i det egna bolaget. */
export async function readRuleReview(companyId: string, reviewId: string): Promise<OpenRuleReview | null> {
  if (!isUuid(reviewId)) return null
  const { data, error } = await tenantSelect(companyId, 'ediel_rule_reviews',
    'id,company_id,environment,rule_id,subject_type,subject_key,metering_point_id,status,input_refs,outcome,rule_edition,documentation,locked_facts,responsible_user_id')
    .eq('id', reviewId).maybeSingle()
  if (error) throw error
  const row = data as unknown as OpenRuleReview | null
  return row?.company_id === companyId ? row : null
}
