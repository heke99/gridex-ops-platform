import { createHash } from 'node:crypto'
import { INVOICE_DEADLINE_LEAD_DAYS, invoiceCadenceDeadlines, type InvoiceCadenceCandidate } from '@/lib/billing/invoiceDeadlineControl'
import { estimateRpc, type EstimateProposal } from '@/lib/billing/estimatedUnderlay'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'

// N26: which deliveries may be invoiced on estimated consumption (a statutory invoice deadline is near and a month lacks
// an underlay), what the estimate is, and the staff member's approval. The database checks all of it again.

export type EstimateCandidate = {
  meteringPointId: string; customerId: string; label: string; month: string
  deadlineKind: 'invoice_cadence' | 'final_invoice'; deadlineOn: string
}
export type ShownEstimate = EstimateProposal & { sha256: string }

const MAX_DEADLINES = 200
const nextMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7)
const minimum = (a: string, b: string) => a < b ? a : b

type Deadline = Omit<EstimateCandidate, 'label' | 'month'> & { from: string; until: string }

async function nearDeadlines(companyId: string, today: string): Promise<Deadline[]> {
  const [cadence, watches] = await Promise.all([
    estimateRpc('gridex_invoice_cadence_candidates_v1', { p_company_id: companyId, p_today: today }),
    tenantSelect(companyId, 'customer_legal_records', 'customer_id,metering_point_id,occurred_on,due_by').eq('kind', 'final_invoice_watch').is('closed_at', null)
      .lte('due_by', addCalendarDays(today, INVOICE_DEADLINE_LEAD_DAYS)).order('due_by', { ascending: true }).limit(MAX_DEADLINES),
  ])
  if (cadence.error) throw cadence.error
  if (watches.error) throw watches.error
  const candidates = (Array.isArray(cadence.data) ? cadence.data : []) as InvoiceCadenceCandidate[]
  const lastEndedMonthDay = addCalendarDays(`${today.slice(0, 7)}-01`, -1)
  return [
    // The day the supply ended is the last delivery day.
    ...((watches.data ?? []) as unknown as Array<{ customer_id: string; metering_point_id: string | null; occurred_on: string; due_by: string }>)
      .flatMap(row => row.metering_point_id ? [{ meteringPointId: row.metering_point_id, customerId: row.customer_id, deadlineKind: 'final_invoice' as const, deadlineOn: row.due_by,
        from: addCalendarDays(row.occurred_on, -92), until: minimum(row.occurred_on, addCalendarDays(today, -1)) }] : []),
    ...invoiceCadenceDeadlines(companyId, today, candidates).flatMap(deadline => {
      const row = candidates.find(candidate => candidate.supply_period_id === deadline.supply_period_id)!
      return [{ meteringPointId: row.metering_point_id, customerId: row.customer_id, deadlineKind: 'invoice_cadence' as const, deadlineOn: deadline.last_day,
        from: deadline.window_start, until: lastEndedMonthDay }]
    }),
  ].sort((a, b) => a.deadlineOn.localeCompare(b.deadlineOn)).slice(0, MAX_DEADLINES)
}

/** Months without a finished underlay for deliveries whose invoice is due soon. Reads only. */
export async function listEstimateCandidates(companyId: string, today = currentStockholmCalendarDate()): Promise<EstimateCandidate[]> {
  const deadlines = await nearDeadlines(companyId, today)
  if (deadlines.length === 0) return []
  const points = [...new Set(deadlines.map(row => row.meteringPointId))], customers = [...new Set(deadlines.map(row => row.customerId))]
  const earliest = deadlines.reduce((first, row) => minimum(first, row.from), today)
  const [underlays, customerRows, supplies, pointRows] = await Promise.all([
    tenantSelect(companyId, 'billing_underlays', 'customer_id,metering_point_id,underlay_year,underlay_month,rebilled_month:payload->>rebilled_month,reconciled_month:payload->>reconciled_month').in('metering_point_id', points).eq('status', 'validated').eq('energy_direction', 'consumption')
      .gte('underlay_year', Number(earliest.slice(0, 4))).limit(1000),
    tenantSelect(companyId, 'customers', 'id,customer_number').in('id', customers).limit(MAX_DEADLINES),
    tenantSelect(companyId, 'customer_supply_periods', 'customer_id,metering_point_id,start_date,actual_start_date').in('metering_point_id', points).limit(1000),
    tenantSelect(companyId, 'metering_points', 'id,metering_point_id,ediel_metering_point_id').in('id', points).limit(MAX_DEADLINES),
  ])
  for (const result of [underlays, customerRows, supplies, pointRows]) if (result.error) throw result.error
  type Row = Record<string, string | number | null>
  const rows = (result: { data: unknown }) => (result.data ?? []) as Row[]
  // A rebill or reconciliation is stored in the month it is made; the month it bills is the finished one.
  const done = new Set(rows(underlays).map(row => `${row.customer_id}:${row.metering_point_id}:${row.rebilled_month ?? row.reconciled_month ?? `${row.underlay_year}-${String(row.underlay_month).padStart(2, '0')}`}`))
  const number = new Map(rows(customerRows).map(row => [row.id, row.customer_number]))
  const facility = new Map(rows(pointRows).map(row => [row.id, row.ediel_metering_point_id ?? row.metering_point_id]))
  const started = (customer: string, point: string) => rows(supplies).filter(row => row.customer_id === customer && row.metering_point_id === point).map(row => String(row.actual_start_date ?? row.start_date ?? '')).filter(Boolean).sort()[0]
  return deadlines.flatMap(row => {
    const start = started(row.customerId, row.meteringPointId)
    const from = start && start > row.from ? start : row.from
    const label = `${number.get(row.customerId) ? `Kund ${number.get(row.customerId)}` : 'Kund utan kundnummer'}, anläggning ${facility.get(row.meteringPointId) ?? 'utan anläggnings-id'}`
    const months: EstimateCandidate[] = []
    for (let month = from.slice(0, 7); month <= row.until.slice(0, 7); month = nextMonth(month)) {
      if (!done.has(`${row.customerId}:${row.meteringPointId}:${month}`)) months.push({ meteringPointId: row.meteringPointId, customerId: row.customerId, deadlineKind: row.deadlineKind, deadlineOn: row.deadlineOn, label, month })
    }
    return months
  })
}

/** Two customers can have the same metering point in one month: a takeover. */
type Scope = { companyId: string; actorUserId: string; customerId: string; meteringPointId: string; month: string }

async function generate(scope: Scope, candidate: EstimateCandidate, proposeEstimates: boolean) {
  return generateBillingUnderlaysForMonth({ companyId: scope.companyId, billingMonth: scope.month, customerId: candidate.customerId, meteringPointId: scope.meteringPointId,
    createdBy: scope.actorUserId, proposeEstimates })
}

export type EstimateOutcome =
  | { kind: 'proposal'; estimates: ShownEstimate[] }
  | { kind: 'ready'; underlays: number }
  | { kind: 'unavailable'; reason: string }

const fingerprint = (estimates: readonly EstimateProposal[]) => createHash('sha256').update(JSON.stringify(estimates)).digest('hex')

async function candidateFor(scope: Scope): Promise<EstimateCandidate | null> {
  return (await listEstimateCandidates(scope.companyId)).find(row => row.customerId === scope.customerId && row.meteringPointId === scope.meteringPointId && row.month === scope.month) ?? null
}

/** Runs the ordinary underlay run first: meter values that have arrived are always used. The rest is estimated. */
async function calculate(scope: Scope, candidate: EstimateCandidate): Promise<EstimateOutcome> {
  const result = await generate(scope, candidate, true)
  const estimates = result.results.flatMap(row => row.estimateProposal ? [row.estimateProposal] : [])
  if (estimates.length > 0) return { kind: 'proposal', estimates: estimates.map(estimate => ({ ...estimate, sha256: fingerprint([estimate]) })) }
  if (result.readyForPricing > 0) return { kind: 'ready', underlays: result.readyForPricing }
  return { kind: 'unavailable', reason: 'Förbrukningen kan inte uppskattas: det saknas både tidigare mätvärden och uppgift om årsförbrukning, eller så hindrar något annat underlaget. Fyll i årsförbrukningen på anläggningen eller öppna underlagen för månaden.' }
}

const NO_LONGER = 'Fristen är inte längre nära eller så finns redan ett underlag för månaden. Ladda om sidan.'

export async function proposeEstimatedInvoice(scope: Scope): Promise<EstimateOutcome> {
  const candidate = await candidateFor(scope)
  return candidate ? calculate(scope, candidate) : { kind: 'unavailable', reason: NO_LONGER }
}

const REFUSALS: Record<string, string> = {
  consumption_estimate_forbidden: 'Du saknar behörighet att godkänna uppskattningen.',
  consumption_estimate_deadline_not_near: NO_LONGER,
  consumption_estimate_meter_value_exists: 'Det har kommit mätvärden för en del av tiden. Räkna fram uppskattningen igen.',
  consumption_estimate_period_already_invoiced: 'Perioden är redan fakturerad på uppskattad förbrukning. Mätvärdena stäms av när de kommer.',
  consumption_estimate_period_invalid: 'Perioden är inte avslutad ännu.',
  consumption_estimate_supply_invalid: 'Leveransen täcker inte hela perioden.',
}

/** Approves exactly the estimates that were shown, then stores the underlay. Pricing and issuing follow the ordinary steps. */
export async function approveEstimatedInvoice(scope: Scope & { shown: readonly string[]; reason: string }): Promise<EstimateOutcome> {
  const reason = scope.reason.trim()
  if (reason.length < 5 || reason.length > 500) return { kind: 'unavailable', reason: 'Skriv varför mätvärden saknas (5–500 tecken).' }
  const candidate = await candidateFor(scope)
  if (!candidate) return { kind: 'unavailable', reason: NO_LONGER }
  const now = await calculate(scope, candidate)
  if (now.kind !== 'proposal') return now
  if (JSON.stringify(now.estimates.map(row => row.sha256).sort()) !== JSON.stringify([...scope.shown].sort())) return now
  for (const estimate of now.estimates) {
    const { error } = await estimateRpc('gridex_approve_consumption_estimate_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_estimate: {
      periodStart: estimate.start, periodEnd: estimate.end, supplyPeriodId: estimate.supplyPeriodId, method: estimate.method, referenceStart: estimate.referenceStart,
      referenceEnd: estimate.referenceEnd, annualKwh: estimate.annualKwh, intervals: estimate.intervals, deadlineKind: candidate.deadlineKind, deadlineOn: candidate.deadlineOn, reason } })
    if (error) {
      const refusal = REFUSALS[error.message ?? '']
      if (!refusal) throw error
      return { kind: 'unavailable', reason: refusal }
    }
  }
  const stored = await generate(scope, candidate, false)
  if (stored.readyForPricing > 0) return { kind: 'ready', underlays: stored.readyForPricing }
  const warning = stored.results.flatMap(row => row.warnings)[0]?.replace(/^[a-z_]+: /, '')
  return { kind: 'unavailable', reason: `Uppskattningen är godkänd men underlaget kunde inte skapas. ${warning ?? 'Öppna underlagen för månaden.'}` }
}
