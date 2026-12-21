// C01/C05 (R44.3 rad 97 och 101). Persisterad prövning av klagomål och tvistlösning
// för samma ärende före avbrott, och spärren i Z08H-kön. Källa: C01 EL 9 kap. 23 c §,
// C05 L 12 kap. 25 § (r443/fristprovning.jsonl:112 och :116). Prövningen är intern
// triage: den kan bara hålla kön eller lämna frågan till manuell prövning, aldrig
// släppa ett avbrott. Varje läsning går genom tenantDb med bolagsfilter.
import { scopedSelect } from '@/lib/customer-legal/db'
import { disputeExceptions, type ConsumerReview } from '@/lib/customer-legal/disconnection'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type DisconnectionReviewInput = {
  companyId: string
  customerId: string
  contractId: string
  meteringPointId: string
  matter: string
  municipalityCode: string
  actionOn: string
  assessedOn: string
  source: string
  applicableLawReviewed: boolean
  complaint: ConsumerReview['complaint']
  resolution: ConsumerReview['resolution']
  complaintAbuseEstablished?: boolean
  resolutionAbuseEstablished?: boolean
  actorUserId: string | null
}

/** Registrerar en ny prövning. Den ersätter den öppna prövningen för samma omfattning. */
export async function recordDisconnectionReview(input: DisconnectionReviewInput): Promise<string> {
  if (!input.companyId) throw new Error('disconnection_review_company_required')
  const { companyId, actorUserId, ...review } = input
  strictIsoDate(review.actionOn, 'actionOn')
  strictIsoDate(review.assessedOn, 'assessedOn')
  const { data, error } = await rpc('gridex_record_customer_disconnection_review_v1', {
    p_company_id: companyId, p_review: review, p_actor_user_id: actorUserId,
  })
  if (error) throw new Error(error.message ?? 'disconnection_review_failed')
  return data as string
}

type ReviewRow = {
  id: string; customer_id: string; contract_id: string; metering_point_id: string; matter: string
  municipality_code: string; action_on: string; action_rule: string; assessed_on: string; source: string
  applicable_law_reviewed: boolean; complaint: string; resolution: string
  complaint_abuse_established: boolean; resolution_abuse_established: boolean
}
// PostgreSQL DATE may be serialized at UTC midnight by the local driver.
const day = (value: unknown) => typeof value === 'string' ? value.replace(/T00:00:00(\.000)?Z$/, '') : ''

/**
 * Z08H-spärren för C01/C05. Regeln väljs av den faktiska åtgärdsdagen (mandatets
 * effectiveAt i Stockholm). Prövningen måste avse samma kund, avtal, mätpunkt,
 * åtgärdsdag och ärende och vara gjord i dag. Klagomålet och tvistlösningen och deras
 * undantag bedöms var för sig; vart och ett spärrar kön självständigt. En fri prövning
 * ger inga luckor men ger aldrig frigivning: övriga spärrar och manuell prövning kvarstår.
 */
export async function disconnectionReviewGaps(companyId: string, scope: {
  customerId: string; contractId: string; pointId: string; actionAt: string; matter: string | null
}, now = new Date()): Promise<string[]> {
  const { data, error } = await scopedSelect(companyId, 'customer_disconnection_reviews',
    'id,customer_id,contract_id,metering_point_id,matter,municipality_code,action_on,action_rule,assessed_on,source,applicable_law_reviewed,complaint,resolution,complaint_abuse_established,resolution_abuse_established')
    .eq('customer_id', scope.customerId).eq('contract_id', scope.contractId).eq('metering_point_id', scope.pointId)
    .is('superseded_at', null).limit(2)
  if (error) throw error
  const rows = (data ?? []) as unknown as ReviewRow[]
  if (rows.length === 0) return ['avbrottsprovning_saknas']
  if (rows.length > 1) return ['flera_oppna_avbrottsprovningar']
  const row = rows[0]
  // The actual action day is the Stockholm calendar day of the mandate's effective time.
  const actionOn = currentStockholmCalendarDate(new Date(scope.actionAt))
  const rule = actionOn < '2027-01-01' ? 'C01' : 'C05'
  // C05: over the year end a review for 31 December is not one for 1 January. The
  // database derives the rule from the reviewed action day; both must agree.
  if (day(row.action_on) !== actionOn || row.action_rule !== rule) return [`${rule}_provning_avser_annan_atgardsdag`]
  if (day(row.assessed_on) !== currentStockholmCalendarDate(now)) return [`${rule}_provning_inaktuell`]
  if (row.applicable_law_reviewed !== true || !row.source?.trim() || !/^\d{4}$/.test(row.municipality_code ?? '')) {
    return [`${rule}_provning_ofullstandig`]
  }
  // Samma omständighet: en öppen underrättelse om en annan betalningsuppmaning är ett annat ärende.
  if (scope.matter !== null && scope.matter !== row.matter) return [`${rule}_provning_avser_annat_arende`]
  const exceptions = disputeExceptions({
    complaint: row.complaint as ConsumerReview['complaint'], resolution: row.resolution as ConsumerReview['resolution'],
    complaintAbuseEstablished: row.complaint_abuse_established, resolutionAbuseEstablished: row.resolution_abuse_established,
  })
  const gaps: string[] = []
  if (!exceptions.complaintClear) gaps.push(`${rule}_klagomal_obesvarat`)
  if (!exceptions.resolutionClear) gaps.push(`${rule}_tvistlosning_pagar`)
  return gaps
}
