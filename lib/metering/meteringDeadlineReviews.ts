// R44.3 rad 40–46, 48–52, 47 och 231: reviewMetering kopplad till den ordinarie driften.
//
// Schemalagt: underlaget läses ur databasen (20261223200400), reviewMetering avgör, och
// utfallet sparas i ediel_rule_reviews med källreferenser och regelutgåva. Handläggaren
// registrerar det som bara nätföretaget vet; då prövas samma objekt om. Prövningen skickar
// inget, ändrar inga mätvärden och påverkar varken fakturering eller utlämnande.
//
// Reglerna M01–M13 vilar på EIFS 2025:1. Från den 1 januari 2027 väljs de bara om föreskriften
// fortfarande är styrkt (J12, lib/ediel/operations/regulationSourceReview.ts).
//
// M14 har ett eget flöde (E73 mot registrerat avtal). M15–M17 är systemansvarigs beräkningar.
import { z } from 'zod'
import { rulesForSubject } from '@/lib/ediel/reviews/reviewRules'
import type { reviewMetering, MeteringEvent, MeteringScope } from '@/lib/ediel/operations/meteringDeadlines'
import { regulationApplies, regulationReader, regulationReference, type RegulationReader, type RegulationSelection } from '@/lib/ediel/operations/regulationSourceReview'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { actOnRuleReview, recordRuleReview, reviewRpc, type RuleReviewReceipt, type RuleReviewStatus } from '@/lib/ediel/reviews/ruleReviewStore'
import { readQualifiedCustomerStructure } from '@/lib/ediel/sources/qualifiedCustomerStructure'
import { resolveCanonicalTenantEdielIdentity } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { instantMicros } from '@/lib/time/instantMicros'
import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'

const uuid = z.string().uuid()
const text = z.string().nullable()
const environment = z.enum(['test', 'production'])
const kind = z.enum(['production', 'daily_withdrawal_quarter', 'monthly_withdrawal'])
const isoDay = z.string().refine(value => { try { return strictIsoDate(value) === value } catch { return false } })
const zoned = z.string().refine(value => /(?:Z|[+-]\d\d:\d\d)$/.test(value) && instantMicros(value) !== null)
const reference = z.string().trim().min(1).max(300)

const periodSchema = z.object({
  companyId: uuid, supplyPeriodId: uuid, customerId: uuid.nullable(), siteId: uuid.nullable(), meteringPointId: uuid, pointReference: text,
  direction: text, gridAreaId: text, gridOwnerEdielId: z.string().max(64).nullable(), environment, startsAt: z.string(), endsAt: text,
  startKind: z.enum(['takeover', 'commenced']).nullable(),
  class: z.object({ kind: kind.nullable(), dailyQuarter: z.boolean() }).passthrough().nullable(),
})
type Period = z.infer<typeof periodSchema>

/** Nätföretagets uppgift, registrerad av en handläggare med referens till beskedet. */
export const dayFactSchema = z.strictObject({ availableOn: isoDay.nullable(), reference })
export const finalDayFactSchema = z.strictObject({ visit: z.boolean(), fuse: z.number().positive().nullable(), reference })
export const monthFactSchema = z.strictObject({ reading: z.enum(['off_cycle', 'disconnected']).nullable(), missedAt: zoned.nullable(),
  occasions: z.array(zoned).max(60), calendarComplete: z.boolean(), reference })
export const shareFactSchema = z.strictObject({ preliminaryAt: zoned, reference })
export const errorFactSchema = z.strictObject({
  detectedOn: isoDay, reviewOn: isoDay.nullable(), rationale: z.string().trim().max(1000).nullable(), cause: z.string().trim().max(1000).nullable(),
  energy: z.strictObject({ amount: z.number(), unit: z.string().max(10), basis: z.enum(['measured', 'calculated']), methodReference: z.string().trim().max(300).nullable() }).nullable(),
  from: zoned.nullable(), until: zoned.nullable(), affected: z.array(z.string().trim().min(1).max(100)).max(50),
  /** Nätföretagets redovisning av felet: ett sparat meddelande i bolaget. */
  reportMessageId: uuid.nullable(),
})

const micros = (value: string) => {
  const result = instantMicros(value)
  if (result === null) throw new Error('metering_review_time_invalid')
  return result
}
/** Mätdygnet i fast UTC+1 (K06). */
const meteringDate = (at: string) => new Date(Date.parse(at) + 3_600_000).toISOString().slice(0, 10)

type Identity = (company: string, env: 'test' | 'production') => Promise<string>
function identityReader(): Identity {
  const cache = new Map<string, Promise<string>>()
  return (company, env) => {
    const key = `${company}|${env}`
    const known = cache.get(key) ?? resolveCanonicalTenantEdielIdentity({ companyId: company, environment: env }).then(identity => identity.legalEdielId).catch(() => '')
    cache.set(key, known)
    return known
  }
}

type Context = { identity: Identity, regulation: RegulationReader }
const contextFor = (now: string, actorUserId: string | null = null): Context => ({ identity: identityReader(), regulation: regulationReader({ now, actorUserId }) })
type ReviewedScope = MeteringScope & { regulation: RegulationSelection, rules: Awaited<ReturnType<typeof rulesForSubject>> }

// Saknas någon part eller punkt i databasen blir utfallet utredning i reviewMetering.
async function scopeOf(context: Context, row: { companyId: string, environment: 'test' | 'production', counterpart: string | null, object: string | null, series: string },
  subjectType: string, subjectKey: string): Promise<ReviewedScope> {
  return { company: row.companyId, principal: await context.identity(row.companyId, row.environment), counterpart: row.counterpart ?? '',
    object: row.object ?? '', series: row.series, environment: row.environment, role: 'DDQ',
    rules: await rulesForSubject(row.companyId, subjectType, subjectKey), regulation: await context.regulation(row.companyId, row.environment) }
}
const periodScope = (context: Context, period: Period, series: string, subjectType: string, subjectKey = series) => scopeOf(context,
  { companyId: period.companyId, environment: period.environment, counterpart: period.gridOwnerEdielId, object: period.pointReference, series }, subjectType, subjectKey)
type Decision = ReturnType<typeof reviewMetering> & { regulationHeld?: true }
function decide(scope: ReviewedScope, source: string, event: MeteringEvent): Decision {
  const rules = scope.rules(event.rule)
  const applicable = regulationApplies(scope.regulation, event.rule, 'day' in event ? event.day : 'month' in event ? `${event.month}-01` : null, rules)
  const decision = rules.reviewMetering(scope, { scope, source, applicable, event })
  return applicable ? decision : { ...decision, regulationHeld: true }
}

type Observation = { status: RuleReviewStatus, result: string, final: boolean }
/** Jämför en mottagning med fristen. Ett försenat värde som har kommit kräver ingen åtgärd. */
function observe(limit: { at: string } | { on: string }, receivedAt: string | null, now: string): Observation {
  const within = (at: string) => 'at' in limit ? micros(at) <= micros(limit.at) : stockholmDateForInstant(at) <= limit.on
  if (receivedAt) return { status: 'observed', result: within(receivedAt) ? 'on_time' : 'late', final: true }
  return within(now) ? { status: 'watch', result: 'pending', final: false } : { status: 'late', result: 'missing', final: false }
}
const investigate = (result: string): Observation => ({ status: 'action_required', result, final: false })
/** Utan styrkt föreskrift finns ingen frist att jämföra med, vad mottagningen än visar. */
const underRegulation = (observation: Observation, decision: Decision | null) => decision?.regulationHeld ? investigate('regulation_source_held') : observation

async function save(scope: ReviewedScope, period: { companyId: string, environment: 'test' | 'production', meteringPointId: string | null }, actor: string | null, ruleId: string,
  subjectType: string, subjectKey: string, observed: Observation, decision: Decision | null, inputRefs: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const rules = scope.rules(ruleId)
  const observation = underRegulation(observed, decision)
  return recordRuleReview(period.companyId, actor, {
    evaluatedEdition: rules.reference, environment: period.environment, ruleId, subjectType, subjectKey, meteringPointId: period.meteringPointId, status: observation.status,
    dueOn: decision?.date ?? null, dueAt: decision?.at ?? null, inputRefs: { ...inputRefs, ...regulationReference(ruleId, rules) },
    outcome: { ...decision, canSend: false, grantAccess: false, result: observation.result, final: observation.final, ...extra },
  })
}

async function candidates<T>(name: string, args: Record<string, unknown>, schema: z.ZodType<T>, sweep?: MeteringReviewResult): Promise<T[]> {
  const { data, error } = await reviewRpc(name, args)
  if (error) throw error
  // Ett manuellt beslut kräver hela det efterfrågade underlaget. I tidsjobbet
  // är varje rad en fristående prövning med egen regel och egen lagring.
  if (!sweep) return z.array(schema).parse(data ?? [])
  if (!Array.isArray(data)) {
    console.error('gridex_list_invalid_response', { list: name })
    throw new Error('gridex_list_invalid_response')
  }
  const accepted: T[] = []
  for (const row of data) {
    const parsed = schema.safeParse(row)
    if (parsed.success) accepted.push(parsed.data)
  }
  const rejected = data.length - accepted.length
  if (rejected) {
    sweep.failed += rejected
    console.error('gridex_list_rows_rejected', { list: name, rejected, total: data.length })
  }
  return accepted
}

// ---- Mät- och avräkningsmetod per leverans ------------------------------------------------
/** F254 (Z31 månad, Z32 dygn) och F217 (Z04 kvart) ur daterat källunderlag, aldrig ur suffix eller fritext. */
async function classify(period: Period, actorUserId: string, now: string) {
  const inside = period.endsAt && micros(period.endsAt) <= micros(now) ? new Date(Date.parse(period.endsAt) - 60_000).toISOString() : now
  const at = micros(inside) < micros(period.startsAt) ? period.startsAt : inside
  const structure = period.customerId && period.siteId
    ? await readQualifiedCustomerStructure({ companyId: period.companyId, customerId: period.customerId, siteId: period.siteId, meteringPointId: period.meteringPointId,
      actorUserId, environment: period.environment, periodStart: at, periodEnd: at }).catch(() => null) : null
  const fields = structure?.status === 'selected' ? structure.fields : null
  const dailyQuarter = fields?.settlementMethod === 'Z32' && fields.measurementMethod === 'Z04'
  const found: z.infer<typeof kind> | null = period.direction === 'production' ? 'production'
    : period.direction !== 'consumption' ? null : dailyQuarter ? 'daily_withdrawal_quarter' : fields?.settlementMethod === 'Z31' ? 'monthly_withdrawal' : null
  return recordRuleReview(period.companyId, null, {
    evaluatedEdition: (await rulesForSubject(period.companyId, 'supply_settlement_class', period.supplyPeriodId))('M02').reference,
    environment: period.environment, ruleId: 'M02', subjectType: 'supply_settlement_class', subjectKey: period.supplyPeriodId, meteringPointId: period.meteringPointId,
    status: found ? 'observed' : 'action_required',
    inputRefs: { supplyPeriodId: period.supplyPeriodId, baselineMessageId: structure?.status === 'selected' ? structure.selection.coverage.baselineSourceMessageId : null },
    outcome: { result: found ? 'proven' : 'settlement_method_not_proven', final: found !== null, kind: found, dailyQuarter,
      settlementMethod: fields?.settlementMethod ?? null, measurementMethod: fields?.measurementMethod ?? null,
      reason: structure?.status === 'unavailable' ? structure.reason : null, canSend: false, grantAccess: false },
  })
}

// ---- M01, M02, M04, M05, M06: mätdygn ------------------------------------------------------
const savedReview = z.object({ id: uuid, final: z.unknown(), documentation: z.record(z.string(), z.unknown()) })
const daySchema = z.object({ scope: periodSchema, watchId: uuid, day: isoDay, status: z.string(), firstReceivedAt: text, finalReceivedAt: text,
  receivedMessageId: uuid.nullable(), reviews: z.record(z.string(), savedReview) })
const WATCH = 'metering_series_watch'

async function reviewDay(context: Context, row: z.infer<typeof daySchema>, actor: string | null, now: string) {
  const period = row.scope, scope = await periodScope(context, period, `${period.supplyPeriodId}:${row.day}`, WATCH, row.watchId)
  const refs = { watchId: row.watchId, supplyPeriodId: period.supplyPeriodId, firstReceivedAt: row.firstReceivedAt, finalReceivedAt: row.finalReceivedAt, receivedMessageId: row.receivedMessageId }
  const receipts: RuleReviewReceipt[] = []
  const first = row.firstReceivedAt ?? row.finalReceivedAt
  const rule = period.class?.kind === 'production' ? 'M01' : 'M02'
  const morning = decide(scope, row.watchId, { rule, day: row.day, kind: period.class?.kind === 'production' ? 'production' : 'daily_withdrawal_quarter' })
  if (!morning.at) receipts.push(await save(scope, period, actor, rule, WATCH, row.watchId, investigate('scope_not_proven'), morning, refs))
  else {
    const observation = observe({ at: morning.at }, first, now)
    if (observation.result !== 'on_time') receipts.push(await save(scope, period, actor, rule, WATCH, row.watchId, observation, morning, refs))
  }
  // M04 räknas bara från nätföretagets egen uppgift om när värdet blev tillgängligt.
  const available = dayFactSchema.safeParse(row.reviews[rule]?.documentation)
  if (available.success && available.data.availableOn) {
    const decision = decide(scope, available.data.reference, { rule: 'M04', day: row.day, availableOn: available.data.availableOn, calendar: 'K05' })
    receipts.push(await save(scope, period, actor, 'M04', WATCH, row.watchId, decision.date ? observe({ on: decision.date }, first, now) : investigate('availability_not_proven'),
      decision, { ...refs, availableOn: available.data.availableOn, reference: available.data.reference }, { calendar: 'K05' }))
  }
  if (row.status === 'forsenad' || row.reviews.M05) {
    const fact = finalDayFactSchema.safeParse(row.reviews.M05?.documentation)
    const decision = decide(scope, fact.success ? fact.data.reference : row.watchId, { rule: 'M05', day: row.day, dailyQuarter: period.class?.dailyQuarter === true,
      visit: fact.success ? fact.data.visit : null, fuse: fact.success ? fact.data.fuse : null })
    // Prövningen sparas under M05. Regeln som gav fristen (M05 eller M06) står i utfallet.
    receipts.push(await save(scope, period, actor, 'M05', WATCH, row.watchId, decision.date ? observe({ on: decision.date }, row.finalReceivedAt, now)
      : row.finalReceivedAt ? { status: 'observed', result: 'received_without_proven_deadline', final: true } : investigate('visit_and_fuse_missing'),
    decision, { ...refs, reference: fact.success ? fact.data.reference : null }, { evidence: fact.success ? 'documented' : 'missing', calendar: 'SFS 1930:173' }))
  }
  return receipts
}

// ---- M03 och M07: leveransmånad -----------------------------------------------------------
const monthSchema = z.object({ scope: periodSchema, month: z.string(), lastDay: isoDay, receivedAt: text, receivedMessageId: uuid.nullable(), documentation: z.record(z.string(), z.unknown()) })
async function reviewMonth(context: Context, row: z.infer<typeof monthSchema>, actor: string | null, now: string) {
  const period = row.scope, key = `${period.supplyPeriodId}:${row.month}`, scope = await periodScope(context, period, key, 'supply_month')
  const fact = monthFactSchema.safeParse(row.documentation), refs = { supplyPeriodId: period.supplyPeriodId, receivedAt: row.receivedAt, receivedMessageId: row.receivedMessageId }
  const reading = fact.success && fact.data.reading ? fact.data.reading : row.receivedAt ? 'actual' : 'missing'
  const decision = decide(scope, period.supplyPeriodId, { rule: 'M03', day: row.lastDay, kind: 'monthly_withdrawal', reading, calendar: 'K05' })
  // Vid avvikande eller frånkopplad avläsning behåller reviewMetering dagen men kräver utredning.
  const observation = !decision.date ? investigate('scope_not_proven') : reading === 'off_cycle' || reading === 'disconnected' ? investigate(`reading_${reading}`)
    : observe({ on: decision.date }, row.receivedAt, now)
  const receipts = [await save(scope, period, actor, 'M03', 'supply_month', key, observation, decision, { ...refs, reference: fact.success ? fact.data.reference : null }, { reading, calendar: 'K05' })]
  if (fact.success && fact.data.missedAt) {
    const next = decide(scope, fact.data.reference, { rule: 'M07', day: row.lastDay, monthly: true, nextAt: null,
      schedule: { scope, source: fact.data.reference, complete: fact.data.calendarComplete, missedAt: fact.data.missedAt, occasions: fact.data.occasions } })
    receipts.push(await save(scope, period, actor, 'M07', 'supply_month', key, next.at && next.status === 'watch' ? observe({ at: next.at }, row.receivedAt, now) : investigate('calendar_incomplete'),
      next, { ...refs, reference: fact.data.reference }))
  }
  return receipts
}

// ---- M09 och M10: prognos vid leveransstart -------------------------------------------------
const startSchema = z.object({ scope: periodSchema, startsAt: z.string(), forecastReceivedAt: text, forecastSeries: z.array(uuid) })
async function reviewStart(context: Context, row: z.infer<typeof startSchema>, now: string) {
  const period = row.scope, scope = await periodScope(context, period, period.supplyPeriodId, 'supply_start'), day = meteringDate(row.startsAt)
  const refs = { supplyPeriodId: period.supplyPeriodId, startsAt: row.startsAt, forecastReceivedAt: row.forecastReceivedAt, forecastSeries: row.forecastSeries }
  if (!period.startKind) return [await save(scope, period, null, 'M09', 'supply_start', period.supplyPeriodId, investigate('start_kind_not_proven'), null, refs)]
  const takeover = period.startKind === 'takeover'
  const decision = decide(scope, period.supplyPeriodId, takeover ? { rule: 'M09', day, monthlyWithdrawal: true } : { rule: 'M10', day, monthlyWithdrawal: true, calendar: 'K05' })
  return [await save(scope, period, null, takeover ? 'M09' : 'M10', 'supply_start', period.supplyPeriodId, decision.date ? observe({ on: decision.date }, row.forecastReceivedAt, now) : investigate('scope_not_proven'),
    decision, refs, takeover ? { months: 12 } : { months: 12, calendar: 'K05' })]
}

// ---- M08, M11, M12, M13: mottagna serier ------------------------------------------------------
const seriesSchema = z.object({ companyId: uuid, seriesId: uuid, messageCode: z.enum(['S03', 'E31', 'E66']), productId: text, gridAreaId: text, pointReference: text,
  meteringPointId: uuid.nullable(), periodStart: text, periodEnd: text, version: z.number().int(), previousSeriesId: uuid.nullable(), correctionReason: text, transactionReference: text,
  messageId: uuid, environment, receivedAt: z.string(), senderEdielId: z.string().max(64).nullable(), previousMessageId: uuid.nullable(), changedObservations: z.number().nullable(), changedFinal: z.number().nullable(),
  documentation: z.record(z.string(), z.unknown()) })
type Series = z.infer<typeof seriesSchema>
const SERIES = 'meter_reading_series'

/** Förbrukning eller förlust enligt tidsserieproduktens PT-kod. Okänd produkt gissas aldrig.
 * Nyckeln är den som databasen sparar: LIN, de fem PIA-koderna och parterna. Dygnsavräkningen slutar på |T. */
function shareCategory(productId: string | null, messageCode: string): 'consumption' | 'loss' | 'not_share' | null {
  const series = /^\d{13}:([A-Z0-9]+(?:\+[A-Z0-9]+){4})(?:\|[A-Z0-9]+:[A-Z0-9]+)*(?:\|T)?$/.exec(productId ?? '')?.[1]
  if (!series) return null
  const product = UTILTS_TIME_SERIES_PRODUCTS.find(row => row.tuple.join('+') === series && row.messageCode === messageCode)
  if (!product) return null
  if (productId?.endsWith('|T') || product.tuple[3] !== 'Z58') return 'not_share'
  switch (product.tuple[1]) {
    case 'U82': case 'U85': return 'consumption'
    case 'Z83': case 'Z86': return 'loss'
    default: return 'not_share'
  }
}

async function reviewShares(context: Context, row: Series, actor: string | null) {
  const category = shareCategory(row.productId, row.messageCode)
  if (category === 'not_share') return []
  const rule = row.messageCode === 'S03' ? 'M11' as const : row.version > 1 ? 'M13' as const : 'M12' as const
  const scope = await scopeOf(context, { companyId: row.companyId, environment: row.environment, counterpart: row.senderEdielId, object: row.gridAreaId, series: row.seriesId }, SERIES, row.seriesId)
  const refs = { seriesId: row.seriesId, messageId: row.messageId, receivedAt: row.receivedAt, previousSeriesId: row.previousSeriesId, productId: row.productId }
  const month = row.periodStart ? meteringDate(row.periodStart).slice(0, 7) : null
  if (!category || !month) return [await save(scope, row, actor, rule, SERIES, row.seriesId, investigate('share_category_not_proven'), null, refs)]
  if (rule !== 'M13') {
    const decision = decide(scope, row.messageId, { rule, month, category })
    return [await save(scope, row, actor, rule, SERIES, row.seriesId, decision.date ? observe({ on: decision.date }, row.receivedAt, row.receivedAt) : investigate('scope_not_proven'), decision, refs, { month, category })]
  }
  // M13: gränsen är nätföretagets faktiska preliminära beräkning. När vi tog emot S03 bevisar
  // bara att den redan var gjord, inte när.
  const fact = shareFactSchema.safeParse(row.documentation), target = addMonthsIso(`${month}-01`, 12).slice(0, 7)
  const decision = decide(scope, fact.success ? fact.data.reference : row.messageId, { rule, month, target, correctedAt: row.receivedAt, preliminaryAt: fact.success ? fact.data.preliminaryAt : '' })
  return [await save(scope, row, actor, rule, SERIES, row.seriesId, decision.status === 'immediate' ? { status: 'observed', result: 'on_time', final: true }
    : investigate(fact.success ? 'not_before_preliminary_calculation' : 'preliminary_calculation_time_missing'), decision, { ...refs, reference: fact.success ? fact.data.reference : null }, { month, category, target })]
}

/** M08: felet i ett tidigare fastställt värde, knutet till exakt serie och revisionspar. */
async function reviewRevision(context: Context, row: Series, actor: string | null, now: string) {
  const scope = await scopeOf(context, { companyId: row.companyId, environment: row.environment, counterpart: row.senderEdielId, object: row.pointReference, series: `${row.previousSeriesId}:${row.seriesId}` }, SERIES, row.seriesId)
  const fact = errorFactSchema.safeParse(row.documentation), known = fact.success ? fact.data : null
  // Rättelsen är den mottagna revisionen själv. Den läses ur databasen och skrivs aldrig in för hand.
  const correctionReference = `${row.messageId}:${row.transactionReference ?? row.seriesId}`
  const day = row.periodStart ? meteringDate(row.periodStart) : ''
  const decision = decide(scope, row.messageId, { rule: 'M08', day, detectedOn: known?.detectedOn ?? '', ...(known ? { assessment: {
    scope, source: known.reportMessageId ?? row.messageId, reviewOn: known.reviewOn, rationale: known.rationale, cause: known.cause,
    energy: known.energy ? { amount: known.energy.amount, unit: known.energy.unit, basis: known.energy.basis, ...(known.energy.methodReference ? { methodReference: known.energy.methodReference } : {}) } : null,
    from: known.from ?? row.periodStart, until: known.until ?? row.periodEnd, affected: known.affected,
    reportReference: known.reportMessageId, correctionReference,
  } } : {}) })
  const missing = decision.assessment?.missing ?? ['detectedOn'], reviewOn = decision.assessment?.reviewOn ?? null
  // 14 dagar är ett råd. Den individuella dagen bevakas när den finns.
  const due = reviewOn ?? decision.date
  const observation = underRegulation(!decision.date ? investigate('detection_date_missing') : missing.length === 0 ? { status: 'observed', result: 'documented', final: true }
    : due !== null && stockholmDateForInstant(now) > due ? { status: 'late', result: 'documentation_missing', final: false } : investigate('documentation_missing'), decision)
  return [await recordRuleReview(row.companyId, actor, {
    evaluatedEdition: scope.rules('M08').reference, environment: row.environment, ruleId: 'M08', subjectType: SERIES, subjectKey: row.seriesId, meteringPointId: row.meteringPointId, status: observation.status, dueOn: due,
    inputRefs: { seriesId: row.seriesId, previousSeriesId: row.previousSeriesId, messageId: row.messageId, previousMessageId: row.previousMessageId, correctionReference,
      reportMessageId: known?.reportMessageId ?? null, changedObservations: row.changedObservations, correctionReason: row.correctionReason, ...regulationReference('M08', scope.rules('M08')) },
    outcome: { ...decision, canSend: false, grantAccess: false, result: observation.result, final: observation.final, advisoryDate: decision.date, missing },
    lockedFacts: { seriesId: row.seriesId, previousSeriesId: row.previousSeriesId },
  })]
}

const reviewSeries = (context: Context, row: Series, actor: string | null, now: string) =>
  row.messageCode === 'E66' ? reviewRevision(context, row, actor, now) : reviewShares(context, row, actor)

// ---- Schemalagd körning -----------------------------------------------------------------------
export type MeteringReviewResult = { classified: number, reviewed: number, changed: number, failed: number, configurationBlocked?: true }

export async function runMeteringDeadlineReviews(input: { actorUserId: string | null, limit?: number, now?: Date }): Promise<MeteringReviewResult> {
  const now = (input.now ?? new Date()).toISOString(), limit = input.limit ?? 100, context = contextFor(now)
  const result: MeteringReviewResult = { classified: 0, reviewed: 0, changed: 0, failed: 0 }
  const each = async <T>(rows: readonly T[], work: (row: T) => Promise<readonly RuleReviewReceipt[]>) => {
    for (const row of rows) {
      try {
        const receipts = await work(row)
        result.reviewed += receipts.length
        result.changed += receipts.filter(receipt => receipt.result !== 'unchanged').length
      } catch {
        // Ett fel på ett objekt stoppar inte de övriga. Nästa körning försöker igen.
        result.failed += 1
        console.warn('[metering-reviews] Prövningen kunde inte sparas')
      }
    }
  }
  if (input.actorUserId) {
    const actorUserId = input.actorUserId
    const periods = await candidates('gridex_metering_class_candidates_v1', { p_now: now, p_limit: Math.min(limit, 20) }, periodSchema, result)
    await each(periods, async period => [await classify(period, actorUserId, now)])
    result.classified = periods.length
  } else result.configurationBlocked = true
  await each(await candidates('gridex_metering_day_candidates_v1', { p_now: now, p_limit: limit }, daySchema, result), row => reviewDay(context, row, null, now))
  await each(await candidates('gridex_metering_month_candidates_v1', { p_now: now, p_limit: limit }, monthSchema, result), row => reviewMonth(context, row, null, now))
  await each(await candidates('gridex_metering_start_candidates_v1', { p_now: now, p_limit: limit }, startSchema, result), row => reviewStart(context, row, now))
  await each(await candidates('gridex_metering_series_candidates_v1', { p_now: now, p_limit: limit }, seriesSchema, result), row => reviewSeries(context, row, null, now))
  return result
}

// ---- Handläggarens uppgift från nätföretaget --------------------------------------------------
const FACTS = { M01: dayFactSchema, M02: dayFactSchema, M05: finalDayFactSchema, M03: monthFactSchema, M13: shareFactSchema, M08: errorFactSchema } as const
export type DocumentableRule = keyof typeof FACTS
export const isDocumentableRule = (rule: string): rule is DocumentableRule => Object.hasOwn(FACTS, rule)

/** Sparar uppgiften, prövar om just det objektet och flyttar bara den interna bevakningsdagen. */
export async function documentMeteringReview(input: { companyId: string, actorUserId: string, documentation: unknown, now?: Date
  review: { id: string, company_id: string, rule_id: string, subject_type: string, subject_key: string } }): Promise<readonly RuleReviewReceipt[]> {
  const { review, companyId, actorUserId } = input
  if (review.company_id !== companyId || !isDocumentableRule(review.rule_id) || ![WATCH, 'supply_month', SERIES].includes(review.subject_type)) throw new Error('ediel_rule_review_not_found')
  const documentation = FACTS[review.rule_id].parse(input.documentation)
  if (review.rule_id === 'M08') await assertReportOwned(companyId, (documentation as z.infer<typeof errorFactSchema>).reportMessageId)
  await actOnRuleReview(companyId, actorUserId, review.id, { action: 'document', input: { documentation } })
  const now = (input.now ?? new Date()).toISOString(), context = contextFor(now, actorUserId), args = { p_now: now, p_limit: 1, p_company_id: companyId }
  if (review.subject_type === WATCH) {
    const [row] = await candidates('gridex_metering_day_candidates_v1', { ...args, p_watch_id: review.subject_key }, daySchema)
    if (!row) throw new Error('ediel_rule_review_not_found')
    const receipts = await reviewDay(context, row, actorUserId, now)
    if (review.rule_id === 'M05') {
      const { error } = await reviewRpc('gridex_metering_watch_individual_due_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_watch_id: row.watchId, p_review_id: review.id, p_now: now })
      if (error) throw error
    }
    return receipts
  }
  if (review.subject_type === 'supply_month') {
    const [row] = await candidates('gridex_metering_month_candidates_v1', { ...args, p_subject: review.subject_key }, monthSchema)
    if (!row) throw new Error('ediel_rule_review_not_found')
    return reviewMonth(context, row, actorUserId, now)
  }
  const [row] = await candidates('gridex_metering_series_candidates_v1', { ...args, p_series_id: review.subject_key }, seriesSchema)
  if (!row) throw new Error('ediel_rule_review_not_found')
  return reviewSeries(context, row, actorUserId, now)
}

async function assertReportOwned(companyId: string, messageId: string | null) {
  if (!messageId) return
  const { data, error } = await reviewRpc('gridex_metering_report_message_v1', { p_company_id: companyId, p_message_id: messageId })
  if (error) throw error
  if (data !== true) throw new Error('metering_error_report_not_in_company')
}
