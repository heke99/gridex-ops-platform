// C01–C08 (R44.3 rad 97, 98, 101 och 102). Persisterad, dokumenterad prövning före
// avbrott och spärren i Z08H-kön och sändningskontrollen. C01/C05 gäller varje
// elanvändare, även företagskunder (källa och ordalydelse i complaintBlock.ts); övriga
// regler gäller konsumenter. Källor (r443/fristprovning.jsonl
// :112–:119): C01 EL 9 kap. 23 c §, C02 EL 11 kap. 2 §, C05 L 12 kap. 25 §, C06 L 16 kap.
// 2 §, C03/C04 EL 11 kap. 3 §, C07/C08 L 16 kap. 3 §. reviewDisconnection gör själva
// bedömningen; den ger högst manuell prövning. Kön går vidare först när bedömningen ger
// manuell prövning och den registrerande användaren uttryckligen har beslutat 'proceed'.
// Varje läsning går genom tenantDb med bolagsfilter.
import { complaintBlockRule } from '@/lib/customer-legal/complaintBlock'
import { scopedSelect } from '@/lib/customer-legal/db'
import { disputeExceptions, remedyFailures, reviewDisconnection, type ConsumerReview } from '@/lib/customer-legal/disconnection'
import { isConsumer, openNotice, openNoticeMatter, openPaymentNoticeCovers, paymentDemandEvidence, socialServicesGaps } from '@/lib/customer-legal/gates'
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
  /** Kommunkod för socialnämnden; krävs bara för konsumenter. */
  municipalityCode?: string
  actionOn: string
  assessedOn: string
  source: string
  applicableLawReviewed: boolean
  complaint: ConsumerReview['complaint']
  resolution: ConsumerReview['resolution']
  complaintAbuseEstablished?: boolean
  resolutionAbuseEstablished?: boolean
  // C02/C06: the documented individual assessment.
  cause?: ConsumerReview['cause']
  material?: boolean
  requestedOn?: string
  remedyBy?: string
  individualPeriodVerified?: boolean
  remedied?: boolean
  seriousHarmRisk?: boolean
  harmExceptionEstablished?: boolean
  /** Other cause than non-payment: the request informed about a possible disconnection. */
  firstWarning?: boolean
  // C03/C07: current facts for non-payment.
  unpaid?: boolean
  disputed?: boolean
  lastDayRule?: 'shift' | 'unchanged' | 'unknown'
  municipalResponse?: 'no_undertaking' | 'no_response_in_time' | 'written_undertaking' | 'unknown'
  municipalResponseOn?: string
  /** The assessor's explicit decision. Only 'proceed' after manual review opens the queue. */
  decision?: 'proceed' | 'hold'
  actorUserId: string
}

/** Registrerar en ny prövning. Den ersätter den öppna prövningen för samma omfattning. */
export async function recordDisconnectionReview(input: DisconnectionReviewInput): Promise<string> {
  if (!input.companyId) throw new Error('disconnection_review_company_required')
  const { companyId, actorUserId, ...review } = input
  strictIsoDate(review.actionOn, 'actionOn')
  strictIsoDate(review.assessedOn, 'assessedOn')
  for (const key of ['requestedOn', 'remedyBy', 'municipalResponseOn'] as const) if (review[key] !== undefined) strictIsoDate(review[key], key)
  const { data, error } = await rpc('gridex_record_customer_disconnection_review_v1', {
    p_company_id: companyId, p_review: review, p_actor_user_id: actorUserId,
  })
  if (error) throw new Error(error.message ?? 'disconnection_review_failed')
  return data as string
}

/** C03/C04: betalningsuppmaningen och dess gemensamma utskick med underrättelsen. */
export async function recordPaymentDemand(input: {
  companyId: string; customerId: string; contractId: string; meteringPointId: string; demandReference: string
  noticeRecordId: string; dispatchedOn: string; dispatchReference: string
  includesDisconnectionInformation: boolean; includesAlternativesInformation: boolean; actorUserId: string
}): Promise<string> {
  const { companyId, actorUserId, ...demand } = input
  strictIsoDate(demand.dispatchedOn, 'dispatchedOn')
  const { data, error } = await rpc('gridex_record_customer_payment_demand_v1', {
    p_company_id: companyId, p_demand: demand, p_actor_user_id: actorUserId,
  })
  if (error) throw new Error(error.message ?? 'payment_demand_failed')
  return data as string
}

/** C03/C07: delgivningen av betalningsuppmaningen, registrerad separat och en gång. */
export async function recordPaymentDemandService(input: {
  companyId: string; demandId: string; servedOn: string; serviceReference: string; actorUserId: string
}): Promise<boolean> {
  strictIsoDate(input.servedOn, 'servedOn')
  const { data, error } = await rpc('gridex_record_customer_payment_demand_service_v1', {
    p_company_id: input.companyId, p_demand_id: input.demandId, p_served_on: input.servedOn,
    p_service_reference: input.serviceReference, p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(error.message ?? 'payment_demand_service_failed')
  return data === true
}

type ReviewRow = {
  id: string; customer_id: string; contract_id: string; metering_point_id: string; matter: string
  municipality_code: string | null; action_on: string; action_rule: string; assessed_on: string; source: string
  applicable_law_reviewed: boolean; complaint: string; resolution: string
  complaint_abuse_established: boolean; resolution_abuse_established: boolean
  cause: ConsumerReview['cause'] | null; material: boolean | null; requested_on: string | null; remedy_by: string | null
  individual_period_verified: boolean | null; remedied: boolean | null; serious_harm_risk: boolean | null
  harm_exception_established: boolean; first_warning: boolean | null; unpaid: boolean | null; disputed: boolean | null
  last_day_rule: string | null; municipal_response: string | null; municipal_response_on: string | null; decision: string | null; created_by: string | null
  created_at: string
}
const columns = ['id', 'customer_id', 'contract_id', 'metering_point_id', 'matter', 'municipality_code', 'action_on', 'action_rule',
  'assessed_on', 'source', 'applicable_law_reviewed', 'complaint', 'resolution', 'complaint_abuse_established',
  'resolution_abuse_established', 'cause', 'material', 'requested_on', 'remedy_by', 'individual_period_verified', 'remedied',
  'serious_harm_risk', 'harm_exception_established', 'first_warning', 'unpaid', 'disputed', 'last_day_rule',
  'municipal_response', 'municipal_response_on', 'decision', 'created_by', 'created_at'].join(',')
// PostgreSQL DATE may be serialized at UTC midnight by the local driver.
const day = (value: unknown) => typeof value === 'string' ? value.replace(/T00:00:00(\.000)?Z$/, '') : ''

/**
 * Z08H-spärren för C01–C08, gemensam för kön och sändningskontrollen. Regeln för
 * hindret (C01/C05) väljs av den faktiska åtgärdsdagen (mandatets effectiveAt i
 * Stockholm). Prövningen måste avse samma kund, avtal, mätpunkt, åtgärdsdag och ärende,
 * vara gjord i dag och registrerad av en användare. Klagomål och tvistlösning bedöms
 * var för sig. Därefter C02/C06 med egen gren för annan orsak än utebliven betalning, och
 * för utebliven betalning betalningsuppmaningens egna bevis (C03/C04, C07/C08).
 */
export async function disconnectionReviewGaps(companyId: string, scope: {
  customerId: string; contractId: string; pointId: string; actionAt: string; matter: string | null
  /** C01/C05 gäller varje elanvändare; C02–C08 bara konsumenter. Utelämnat: konsument. */
  consumer?: boolean
}, now = new Date()): Promise<string[]> {
  const consumer = scope.consumer !== false
  const { data, error } = await scopedSelect(companyId, 'customer_disconnection_reviews', columns)
    .eq('customer_id', scope.customerId).eq('contract_id', scope.contractId).eq('metering_point_id', scope.pointId)
    .is('superseded_at', null).limit(2)
  if (error) throw error
  const rows = (data ?? []) as unknown as ReviewRow[]
  if (rows.length === 0) return ['avbrottsprovning_saknas']
  if (rows.length > 1) return ['flera_oppna_avbrottsprovningar']
  const row = rows[0]
  // The actual action day is the Stockholm calendar day of the mandate's effective time.
  const actionOn = currentStockholmCalendarDate(new Date(scope.actionAt))
  const today = currentStockholmCalendarDate(now)
  const rule = complaintBlockRule(actionOn)
  // C05: over the year end a review for 31 December is not one for 1 January. The
  // database derives the rule from the reviewed action day; both must agree.
  if (day(row.action_on) !== actionOn || row.action_rule !== rule) return [`${rule}_provning_avser_annan_atgardsdag`]
  if (day(row.assessed_on) !== today) return [`${rule}_provning_inaktuell`]
  // Kommunkoden hör till socialnämndsreglerna och krävs bara för konsumenter.
  if (row.applicable_law_reviewed !== true || !row.source?.trim() || (consumer && !/^\d{4}$/.test(row.municipality_code ?? ''))
    || typeof row.created_by !== 'string' || !row.created_by) {
    return [`${rule}_provning_ofullstandig`]
  }
  // Prövningen gäller bara så länge kundens fakta inte ändrats efter den (läses vid varje kö och sändning).
  const changed = await changedSinceReview(companyId, row)
  if (changed.length) return changed
  // Samma omständighet: en öppen underrättelse om en annan betalningsuppmaning är ett annat ärende.
  if (scope.matter !== null && scope.matter !== row.matter) return [`${rule}_provning_avser_annat_arende`]
  const exceptions = disputeExceptions({
    complaint: row.complaint as ConsumerReview['complaint'], resolution: row.resolution as ConsumerReview['resolution'],
    complaintAbuseEstablished: row.complaint_abuse_established, resolutionAbuseEstablished: row.resolution_abuse_established,
  })
  const gaps: string[] = []
  if (!exceptions.complaintClear) gaps.push(`${rule}_klagomal_obesvarat`)
  if (!exceptions.resolutionClear) gaps.push(`${rule}_tvistlosning_pagar`)
  if (gaps.length) return gaps
  // Företagskund: bara 9 kap. 23 c § / 12 kap. 25 §. Prövningens uttryckliga beslut krävs.
  if (!consumer) return row.decision === 'proceed' ? [] : ['avbrott_manuellt_beslut_saknas']

  // C02/C06: the rule follows the day of the request for correction.
  const requestedOn = day(row.requested_on)
  const remedyRule = (requestedOn || actionOn) < '2027-01-01' ? 'C02' : 'C06'
  if (row.cause !== 'payment' && row.cause !== 'other') return [`${remedyRule}_bedomning_saknas`]
  const facts: ConsumerReview = {
    scope: { company: companyId, customer: row.customer_id, contract: row.contract_id, point: row.metering_point_id,
      matter: row.matter, municipality: row.municipality_code ?? '' },
    source: row.source, assessedOn: today, applicableLawReviewed: true,
    complaint: row.complaint as ConsumerReview['complaint'], resolution: row.resolution as ConsumerReview['resolution'],
    complaintAbuseEstablished: row.complaint_abuse_established, resolutionAbuseEstablished: row.resolution_abuse_established,
    material: row.material === true, requestedOn, remedyBy: day(row.remedy_by),
    individualPeriodVerified: row.individual_period_verified === true, remedied: row.remedied !== false,
    seriousHarmRisk: row.serious_harm_risk !== false, harmExceptionEstablished: row.harm_exception_established === true,
    firstWarning: row.first_warning === true, cause: row.cause, payment: null,
  }
  // The period must have run out before today's documented assessment, not on its last day.
  const failures = remedyFailures(facts, today)
  if (failures.length) return failures.map(failure => `${remedyRule}_${failure}`)

  let paymentGap: string | null = null
  if (row.cause === 'payment') {
    const notice = await openNotice(companyId, row.customer_id)
    const demand = notice && notice.contractId === row.contract_id && notice.pointId === row.metering_point_id
      ? await paymentDemandEvidence(companyId, row.customer_id, { contractId: row.contract_id, pointId: row.metering_point_id, reference: row.matter })
      : null
    if (!notice || !demand) return ['betalningsuppmaning_ej_styrkt']
    facts.payment = {
      demand: demand.demand_reference, noticeFor: notice.reference, servedDemand: demand.served_on ? demand.demand_reference : '',
      notice: notice.notice, simultaneousDispatchVerified: demand.notice_record_id === notice.id
        && demand.dispatched_on === notice.notice.paymentDemandSentOn && demand.dispatched_on === notice.notice.notifiedOn,
      servedOn: demand.served_on ?? '', alternativesInTime: demand.includes_alternatives_information === true,
      warning: demand.includes_disconnection_information === true, unpaid: row.unpaid === true, disputed: row.disputed !== false,
      lastDayRule: (row.last_day_rule as 'shift' | 'unchanged' | 'unknown' | null) ?? 'unknown',
      municipalResponseOn: day(row.municipal_response_on) || undefined,
      municipalResponse: (row.municipal_response as 'no_undertaking' | 'no_response_in_time' | 'written_undertaking' | 'unknown' | null) ?? 'unknown',
    }
  } else if (row.first_warning !== true) {
    // Other cause: the request must inform about a possible disconnection.
    return [`${remedyRule}_varning_saknas`]
  }

  const outcome = reviewDisconnection(facts.scope, today, facts) as ReturnType<typeof reviewDisconnection> & { deadline?: string }
  if (outcome.status === 'held') {
    const p = facts.payment
    switch (outcome.reason) {
      case 'service':
        paymentGap = !p?.servedOn ? 'betalningsuppmaning_ej_delgiven'
          : p.warning !== true ? 'betalningsuppmaning_saknar_avbrottsinformation'
          : p.alternativesInTime !== true ? 'betalningsuppmaning_saknar_alternativ'
          : 'betalningsuppmaning_delgivning_avviker'
        break
      case 'K08': paymentGap = 'K08_sista_dag_ej_faststalld'; break
      case 'C04': case 'C08': paymentGap = `${outcome.reason}_underrattelse_avviker`; break
      case 'C03': case 'C07':
        paymentGap = outcome.deadline && today <= outcome.deadline ? `${outcome.reason}_frist_ej_utgangen`
          : p?.unpaid !== true ? `${outcome.reason}_fordran_ej_obetald` : `${outcome.reason}_fordran_tvistig`
        break
      default: paymentGap = `${outcome.reason}_held`
    }
    return [paymentGap]
  }
  // manual_review: the documented assessment exists. Only its explicit decision opens the queue.
  return row.decision === 'proceed' ? [] : ['avbrott_manuellt_beslut_saknas']
}

// Statusvärden som ändrar fordran: betald, delvis betald, krediterad, makulerad eller bestridd.
// provider_status saknar CHECK; värdena är ProviderInvoiceState (lib/billing/providerEventProcessor.ts,
// där SETTLEMENT_STATES är exakt dessa fem) samt file_created/file_stopped, som inte ändrar fordran.
// invoice_export_items.status (CHECK): pending, sent, failed, cancelled, credited, disputed, rejected,
// configuration_error, failed_retryable, needs_review, restricted_review; bara de tre nedan ändrar
// fordran, övriga gäller överföringen. customer_invoices.status (CHECK): draft, issued, sent, paid,
// overdue, cancelled, credited, failed; paid, cancelled och credited ändrar fordran.
// Samma listor finns i gridex_complaint_block_gaps_v1 (20261223800000).
export const DEBT_CHANGING_PROVIDER_STATES = ['partially_paid', 'paid', 'credited', 'cancelled', 'disputed'] as const
export const DEBT_CHANGING_EXPORT_STATES = ['cancelled', 'credited', 'disputed'] as const
export const DEBT_CHANGING_INVOICE_STATES = ['paid', 'cancelled', 'credited'] as const
const CASE_ID_LIMIT = 1000

/**
 * Prövningen bygger på granskarens bedömning vid created_at. Om kundens fakturor för avtalet
 * (eller utan avtal) därefter fått en status som ändrar fordran, eller om ett kundärende för
 * kunden skapats, ändrats eller fått en ny händelse (customer_case_events, och ärendets
 * revisionsrader i audit_logs), krävs en ny prövning. Kundärenden har ingen egen typ för
 * klagomål eller tvist, så varje sådan ändring räknas. En läsning som misslyckas spärrar.
 * Samma tidpunkt som prövningen räknas som efter (samma i gridex_complaint_block_gaps_v1).
 */
async function changedSinceReview(companyId: string, row: ReviewRow): Promise<string[]> {
  const since = row.created_at
  const covered = (contract: unknown) => contract === null || contract === undefined || contract === row.contract_id
  const failed = ['efterhandskontroll_kunde_inte_lasas']
  try {
    if (typeof since !== 'string' || !Number.isFinite(Date.parse(since))) return failed
    const [exports, exportStates, invoices, cases, caseEvents] = await Promise.all([
      scopedSelect(companyId, 'invoice_export_items', 'customer_contract_id')
        .eq('customer_id', row.customer_id).in('provider_status', [...DEBT_CHANGING_PROVIDER_STATES]).gte('updated_at', since).limit(50),
      scopedSelect(companyId, 'invoice_export_items', 'customer_contract_id')
        .eq('customer_id', row.customer_id).in('status', [...DEBT_CHANGING_EXPORT_STATES]).gte('updated_at', since).limit(50),
      scopedSelect(companyId, 'customer_invoices', 'customer_contract_id,contract_id')
        .eq('customer_id', row.customer_id).in('status', [...DEBT_CHANGING_INVOICE_STATES]).gte('updated_at', since).limit(50),
      scopedSelect(companyId, 'customer_cases', 'id,created_at,updated_at')
        .eq('customer_id', row.customer_id).limit(CASE_ID_LIMIT),
      scopedSelect(companyId, 'customer_case_events', 'id')
        .eq('customer_id', row.customer_id).gte('created_at', since).limit(1),
    ])
    if (exports.error || exportStates.error || invoices.error || cases.error || caseEvents.error) return failed
    const gaps: string[] = []
    const exportRows = [...(exports.data ?? []), ...(exportStates.data ?? [])] as unknown as Array<{ customer_contract_id: string | null }>
    const invoiceRows = (invoices.data ?? []) as unknown as Array<{ customer_contract_id: string | null; contract_id: string | null }>
    if (exportRows.some(r => covered(r.customer_contract_id))
      || invoiceRows.some(r => covered(r.customer_contract_id ?? r.contract_id))) gaps.push('betalningsstatus_andrad_efter_provning')
    const caseRows = (cases.data ?? []) as unknown as Array<{ id: string; created_at: string; updated_at: string | null }>
    // Fler ärenden än gränsen kan inte prövas fullständigt.
    if (caseRows.length >= CASE_ID_LIMIT) return failed
    const after = (value: string | null | undefined) => typeof value === 'string' && Date.parse(value) >= Date.parse(since)
    let caseChanged = caseRows.some(r => after(r.created_at) || after(r.updated_at)) || (caseEvents.data ?? []).length > 0
    if (!caseChanged && caseRows.length) {
      // Ändringar som inte rör updated_at syns i ärendets revisionsrader.
      const audit = await scopedSelect(companyId, 'audit_logs', 'id').eq('entity_type', 'customer_cases')
        .in('entity_id', caseRows.map(r => r.id)).gte('created_at', since).limit(1)
      if (audit.error) return failed
      caseChanged = (audit.data ?? []).length > 0
    }
    if (caseChanged) gaps.push('kundarende_efter_provning')
    return gaps
  } catch {
    return failed
  }
}

/**
 * Z08H-spärren, samma för kön och sändningskontrollen. C01/C05 gäller varje elanvändare;
 * socialnämnden och C02–C08 bara konsumenter. En bedömning med annan orsak än utebliven
 * betalning går förbi underrättelsen bara när ingen underrättelse om betalningsuppmaning är
 * öppen för samma avtal och mätpunkt; annars prövas både socialnämndsspärren och ärendet.
 */
export async function z08hLegalGaps(companyId: string, scope: {
  customerId: string; contractId: string; pointId: string; actionAt: string
}, now = new Date()): Promise<string[]> {
  const consumer = await isConsumer(companyId, scope.customerId)
  if (!consumer) return disconnectionReviewGaps(companyId, { ...scope, matter: null, consumer: false }, now)
  const cause = await documentedDisconnectionCause(companyId, scope)
  const noticeOpen = await openPaymentNoticeCovers(companyId, scope.customerId, scope)
  const withoutNotice = cause === 'other' && !noticeOpen
  const social = withoutNotice ? [] : await socialServicesGaps(companyId, scope.customerId, scope)
  const review = await disconnectionReviewGaps(companyId, {
    ...scope, consumer: true, matter: withoutNotice ? null : await openNoticeMatter(companyId, scope.customerId),
  }, now)
  return [...new Set([...social, ...review])]
}

/**
 * C02/C06 separate branch: the documented cause of the single open review. The social
 * services notice (C04/C08) is triggered by the payment demand; for a documented other
 * cause the review itself, including its warning, governs the queue.
 */
export async function documentedDisconnectionCause(companyId: string, scope: {
  customerId: string; contractId: string; pointId: string
}): Promise<'payment' | 'other' | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_disconnection_reviews', 'cause')
    .eq('customer_id', scope.customerId).eq('contract_id', scope.contractId).eq('metering_point_id', scope.pointId)
    .is('superseded_at', null).limit(2)
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<{ cause: string | null }>
  return rows.length === 1 && (rows[0].cause === 'payment' || rows[0].cause === 'other') ? rows[0].cause : null
}
