// Uppskattad förbrukning när nätägarens mätvärden saknas. Databasen avgör om fristen är ute, om nätägaren är
// påmind och varifrån årsförbrukningen kommer; här räknas timmarna fram och sparas med metod och underlag.
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { isFromTestSystem } from '@/lib/ediel/core/testSystem'
import { parseInboundProdatBusinessData } from '@/lib/ediel/inboundCases'
import { createCustomerInfoRequest } from '@/lib/onboarding/infoRequests'
import { isSharedBillingFailure } from './monthlyReview'
import { estimateMissingConsumption, type ConsumptionEstimate, type TimeWindow } from './consumptionEstimate'

export type AnnualSource = 'grid_owner' | 'contract' | 'customer' | 'template'
export type EstimateSource = 'history' | AnnualSource
export type EstimateSettings = {
  revision: number
  /** Schablonvärdena används bara från plattformens godkända version eller från bolagets egna sparade värden. */
  templatesApproved: boolean
  privateAnnualKwh: number
  privateApartmentAnnualKwh: number
  businessAnnualKwh: number
  maxConsecutiveMonths: number
  waitDays: number
}
export type StoredEstimate = ConsumptionEstimate & { id: string; source: EstimateSource; annualKwh: number | null; settingsRevision: number }
export type EstimateOutcome =
  | { kind: 'ready'; estimate: StoredEstimate }
  /** `review`: ett fel i kundens uppgifter som behöver ett ärende. */
  /** `unknown`: kunden saknar både historik och uppgift om årsförbrukning, så nätägaren behöver kontaktas redan under väntan. */
  | { kind: 'wait'; message: string; review?: true; unknown?: boolean }
  | { kind: 'annual_missing'; message: string }

type Basis = {
  state: 'ready' | 'mail_review' | 'waiting_deadline' | 'waiting_reminder' | 'limit_reached'
  settings: EstimateSettings
  customerType: 'private' | 'business'
  /** Saknar statementId när uppgiften är kundens egen och ingen har bekräftat den. */
  annual: { source: AnnualSource; annualKwh: number; statementId?: string } | null
  /** Uppgift på anläggningen utan styrkt ursprung, till exempel från en ansökan eller en import. */
  unconfirmedAnnual?: { source: 'customer'; annualKwh: number } | null
  /** Tomt tills schablonvärdena är godkända. */
  templateKwh: number | null
  waitUntil?: string
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
export const estimateRpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)
  if (error) throw error
  return data as T
}

export const ESTIMATE_SOURCE_LABELS: Record<EstimateSource, string> = {
  history: 'kundens tidigare förbrukning',
  grid_owner: 'årsförbrukning från nätägaren',
  contract: 'årsförbrukning från avtalet',
  customer: 'årsförbrukning som kunden har uppgett',
  template: 'schablon för kundtypen',
}
export const ESTIMATE_METHOD_LABELS: Record<ConsumptionEstimate['method'], string> = {
  same_period_last_year: 'samma period föregående år, timme för timme',
  recent_four_weeks: 'kundens senaste fyra veckor med mätvärden, justerade för årstiden',
  annual_consumption_profile: 'årsförbrukningen fördelad på månaden och jämnt över månadens timmar',
}

/** Nätägarens senaste uppgift om årsförbrukning för kunden och anläggningen, om den finns i ett mottaget meddelande. */
async function rememberGridOwnerAnnual(input: { companyId: string; customerId: string; meteringPointId: string }) {
  const db = tenantDb(input.companyId)
  type Query = ReturnType<ReturnType<typeof supabaseService.from>['select']>
  const [point, messages] = await Promise.all([
    (db.from('metering_points').select('metering_point_id') as Query).eq('id', input.meteringPointId).maybeSingle(),
    (db.from('ediel_messages').select('*') as Query).eq('customer_id', input.customerId)
      .eq('metering_point_id', input.meteringPointId).eq('direction', 'inbound').eq('message_family', 'PRODAT')
      .eq('environment', 'production').eq('message_standard', 'edifact').is('failure_reason', null)
      .order('created_at', { ascending: false }).limit(10),
  ])
  if (point.error) throw point.error
  if (messages.error) throw messages.error
  const facility = (point.data as { metering_point_id?: string } | null)?.metering_point_id
  for (const message of (messages.data ?? []) as unknown as Array<{ id: string; environment: string; raw_payload: string | null }>) {
    if (message.environment !== 'production' || !message.raw_payload || isFromTestSystem(message.raw_payload)) continue
    let annualKwh: number | null = null
    try {
      const { site } = parseInboundProdatBusinessData(message as unknown as Parameters<typeof parseInboundProdatBusinessData>[0])
      if (site.facilityId === facility) annualKwh = typeof site.annualEnergyKwh === 'number' ? site.annualEnergyKwh : null
    } catch { continue }
    if (annualKwh === null || !(annualKwh > 0) || annualKwh > 100_000_000) continue
    try {
      await estimateRpc('gridex_save_annual_consumption_v1', {
        p_company_id: input.companyId, p_customer_id: input.customerId, p_metering_point_id: input.meteringPointId,
        p_source: 'grid_owner', p_annual_kwh: annualKwh, p_actor_user_id: null, p_note: null, p_source_message_id: message.id,
      })
    } catch (error) {
      // Databasen prövar mottagningen mot original och bedömning. En äldre verifierad uppgift kan finnas.
      if ((error as { message?: string } | null)?.message === 'annual_consumption_message_unverified') continue
      throw error
    }
    return
  }
}

/** Skapar ett underlag för begäran till nätägaren en gång per anläggning. Sändningen styrs som övriga begäran. */
async function requestAnnual(input: { companyId: string; actorUserId: string | null; customerId: string; meteringPointId: string }) {
  if (!input.actorUserId) return
  await createCustomerInfoRequest({
    companyId: input.companyId, actorUserId: input.actorUserId, customerId: input.customerId, meteringPointId: input.meteringPointId,
    requestType: 'z01_customer_masterdata', targetPartyType: 'grid_owner', requestedDataCategories: ['annual_consumption'],
    notes: 'Årsförbrukning behövs för att kunna uppskatta förbrukningen när mätvärden saknas.',
    automationKey: `annual-consumption:${input.customerId}:${input.meteringPointId}`, automationOrigin: 'consumption_estimate',
  })
}

/** Fel i kundens egna uppgifter stoppar bara kunden. Anslutning, behörighet, lås och okända databasfel gäller hela körningen. */
export function onlyThisCustomer(error: unknown): boolean {
  const { code, message } = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown }
  return !isSharedBillingFailure(error) && message !== 'service_role_required' && (code == null ? error instanceof Error : /^(22|23|P0001|P0002)/.test(String(code)))
}

const mailReviewMessage = 'estimate_mail_review: Granska svaret från nätägaren innan förbrukningen uppskattas. Kundens faktura väntar.'
const limitMessage = 'estimate_limit_reached: Förbrukningen har redan uppskattats i så många månader som bolaget tillåter utan riktiga mätvärden. Kontakta nätägaren.'

/* Ett mejlsvar eller sista tillåtna månaden kan ha tillkommit efter förberedelsen.
 * Isolera enbart den uppskattning som databasen nekade. */
export async function holdRefusedEstimate<T extends { underlay: Record<string, unknown> }>(
  error: unknown, companyId: string, actorUserId: string | null, stores: T[],
) {
  const issue = error as { code?: string; message?: string; details?: string } | null
  if (issue?.code !== '23514' || !issue.details) return
  const mailReview = issue.message === 'billing_underlay_estimate_mail_review'
  if (!mailReview && issue.message !== 'billing_underlay_estimate_limit_reached') return
  let scope: { companyId?: string; customerId?: string; meteringPointId?: string; estimateId?: string } | null
  try { scope = JSON.parse(issue.details) } catch { return }
  if (scope?.companyId !== companyId || !scope.customerId || !scope.meteringPointId || !scope.estimateId) return
  const entry = stores.find(({ underlay }) => {
    const payload = underlay.payload as { estimate?: { id?: string } } | undefined
    return underlay.customer_id === scope.customerId && underlay.metering_point_id === scope.meteringPointId &&
      payload?.estimate?.id === scope.estimateId
  })
  if (!entry) return
  if (mailReview) return { entry, warning: mailReviewMessage }
  // Vid månadsgränsen skapas uppgiften på nytt efter återställningen av hela satsen.
  await estimateRpc<Basis>('gridex_read_estimate_basis_v1', {
    p_company_id: companyId, p_customer_id: scope.customerId, p_metering_point_id: scope.meteringPointId,
    p_start: entry.underlay.billing_period_start, p_end: entry.underlay.billing_period_end, p_actor_user_id: actorUserId,
  })
  return { entry, warning: limitMessage }
}

type PrepareInput = {
  companyId: string
  actorUserId: string | null
  billingMonth: string
  customerId: string
  meteringPointId: string
  supplyPeriodId: string
  contractId: string
  periodStart: string
  periodEnd: string
  windows: TimeWindow[]
  stepMs: number
}

export async function prepareConsumptionEstimate(input: PrepareInput): Promise<EstimateOutcome> {
  try {
    return await prepare(input)
  } catch (error) {
    if (!onlyThisCustomer(error)) throw error
    const issue = error as { code?: string; message?: string }
    if (issue.code === '23514' && issue.message === 'estimate_mail_review') return { kind: 'wait', message: mailReviewMessage }
    console.error('[consumption-estimate] customer estimate failed', { companyId: input.companyId, meteringPointId: input.meteringPointId, error: String((error as { message?: unknown }).message ?? error) })
    return { kind: 'wait', review: true, message: `estimate_failed: Förbrukningen för ${input.billingMonth} kunde inte uppskattas. Kontrollera kundens årsförbrukning, avtal och leveransperiod. Kundens faktura väntar.` }
  }
}

async function prepare(input: PrepareInput): Promise<EstimateOutcome> {
  await rememberGridOwnerAnnual(input)
  const basis = await estimateRpc<Basis>('gridex_read_estimate_basis_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_metering_point_id: input.meteringPointId,
    p_start: input.periodStart, p_end: input.periodEnd, p_actor_user_id: input.actorUserId,
  })
  if (basis.state === 'mail_review') return { kind: 'wait', message: mailReviewMessage }
  const annual = basis.annual ?? (basis.customerType === 'private' && basis.settings.templatesApproved === true && basis.templateKwh !== null ? { source: 'template' as const, annualKwh: basis.templateKwh } : null)
  const estimate = await estimateMissingConsumption({
    companyId: input.companyId, customerId: input.customerId, meteringPointId: input.meteringPointId,
    windows: input.windows, stepMs: input.stepMs, annualKwh: annual?.annualKwh ?? null,
  })
  // Fråga i god tid, redan under väntan på mätvärdena.
  if (!basis.annual?.statementId && estimate?.method !== 'same_period_last_year' && estimate?.method !== 'recent_four_weeks') {
    // Går begäran inte att skapa fortsätter de övriga kunderna. Medarbetaren får ändå en uppgift om det behövs.
    await requestAnnual(input).catch((error) => console.error('[consumption-estimate] annual consumption request failed', {
      companyId: input.companyId, meteringPointId: input.meteringPointId, error: error instanceof Error ? error.message : String(error),
    }))
  }
  const unknown = !estimate || (estimate.method === 'annual_consumption_profile' && annual?.source === 'template')
  if (basis.state === 'waiting_deadline') {
    return { kind: 'wait', unknown, message: `estimate_waiting_deadline: Mätvärden saknas. Fakturan väntar på nätägaren till och med ${basis.waitUntil ?? 'fristens slut'} innan förbrukningen uppskattas.` }
  }
  if (basis.state === 'waiting_reminder') {
    return { kind: 'wait', unknown, message: 'estimate_waiting_reminder: Mätvärden saknas. Påminn nätägaren innan förbrukningen uppskattas.' }
  }
  if (basis.state === 'limit_reached') {
    return { kind: 'wait', message: limitMessage }
  }
  if (!estimate && basis.customerType === 'private') {
    return { kind: 'wait', review: true, message: 'estimate_templates_unapproved: Kunden saknar tidigare förbrukning och årsförbrukning, och det finns ingen godkänd schablon. Ange kundens årsförbrukning eller spara egna schablonvärden under Fakturainställningar → Uppskattad förbrukning.' }
  }
  if (!estimate) {
    await estimateRpc('gridex_request_annual_consumption_v1', {
      p_company_id: input.companyId, p_customer_id: input.customerId, p_metering_point_id: input.meteringPointId,
      p_billing_month: input.billingMonth, p_template_kwh: basis.templateKwh, p_unconfirmed_kwh: basis.unconfirmedAnnual?.annualKwh ?? null, p_actor_user_id: input.actorUserId,
    })
    return { kind: 'annual_missing', message: 'estimate_annual_missing: Företaget saknar tidigare förbrukning och uppgift om årsförbrukning. Ange eller bekräfta årsförbrukningen under Fakturainställningar → Uppskattad förbrukning.' }
  }
  const source: EstimateSource = estimate.method === 'annual_consumption_profile' && annual ? annual.source : 'history'
  const annualKwh = source === 'history' ? null : annual?.annualKwh ?? null
  const id = await estimateRpc<string>('gridex_save_consumption_estimate_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId,
    p_estimate: {
      customerId: input.customerId, meteringPointId: input.meteringPointId, supplyPeriodId: input.supplyPeriodId, contractId: input.contractId,
      periodStart: input.periodStart, periodEnd: input.periodEnd, method: estimate.method, source, settingsRevision: basis.settings.revision,
      basis: { annualKwh, referenceStart: estimate.referenceStart, referenceEnd: estimate.referenceEnd, seasonFactor: estimate.seasonFactor, stepMinutes: input.stepMs / 60_000 },
      intervals: estimate.intervals,
    },
  })
  return { kind: 'ready', estimate: { ...estimate, id, source, annualKwh, settingsRevision: basis.settings.revision } }
}
