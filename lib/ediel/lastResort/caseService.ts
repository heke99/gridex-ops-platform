// Sparade ärenden om sistahandsleverans. Varje kommando läser ett sammanhängande underlag
// ur databasen, låter beslutsfunktionen pröva det och sparar underlag, utfall, regelutgåva
// och uppgifter i samma transaktion. Ingenting skickas till kund eller marknad.
import 'server-only'
import { randomUUID } from 'node:crypto'
import {
  allowedOutcomes, gridAreaForEvent, isMarketedOn, planTasks, reviewCase, reviewTakeoverTerms, toRuleEnvironment, LAST_RESORT_EFFECT_LABELS, LAST_RESORT_REASONS,
  type ContractFollowUpResult, type LastResortContext, type LastResortKind, type LastResortOutcome, type LastResortReview,
  type LastResortState, type LastResortStateInput, type LastResortSteps,
} from '@/lib/ediel/lastResort/caseModel'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant, stockholmDayEndUtc } from '@/lib/time/stockholm'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type LastResortActor = { companyId: string; actorUserId: string }
export type StoredState = LastResortState & { revision: number; eventKey: string }
export type LastResortOptions = {
  company: LastResortContext['company']
  responsibles: { id: string; name: string }[]
  gridOwners: { id: string; name: string; edielId: string | null }[]
}
export type LastResortBundle = LastResortOptions & LastResortContext & {
  contracts: { id: string; number: string | null; status: string }[]
  case: null | {
    id: string; customerId: string; status: string; priority: string; title: string; nextAction: string | null
    assignedTo: string | null; createdAt: string; updatedAt: string; state: StoredState
  }
  events: { id: string; type: string; status: string; message: string; createdBy: string | null; createdAt: string; payload: { state?: StoredState } }[]
  tasks: { id: string; type: string; status: string; title: string; description: string | null; dueAt: string | null; assignedTo: string | null; draft: string | null }[]
}

/** Felkod som får visas för handläggaren. Övriga fel visas inte. */
export class LastResortError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'LastResortError'
  }
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args)
  if (error) {
    const code = /last_resort_[a-z_]+/.exec(error.message ?? '')?.[0]
    if (code) throw new LastResortError(code)
    throw new Error(`last_resort_database_failed:${error.code ?? 'okänt fel'}`)
  }
  return data as T
}

const scope = (actor: LastResortActor) => {
  if (!actor.companyId || !actor.actorUserId) throw new LastResortError('last_resort_forbidden')
  return { p_company_id: actor.companyId, p_actor_user_id: actor.actorUserId }
}
const today = () => stockholmDateForInstant(new Date())
/** Måldagens slut i svensk tid. Databasen tar emot tiden och räknar inte om den. */
const dueAt = (day: string) => stockholmDayEndUtc(day).toISOString()
const plannedTasks = (state: LastResortState, context: LastResortContext) => planTasks(state, context).map(task => ({ ...task, dueAt: dueAt(task.dueOn) }))

export const readLastResortOptions = (actor: LastResortActor) => call<LastResortOptions>('gridex_last_resort_read_v1', scope(actor))
export const readLastResortCase = (actor: LastResortActor, caseId: string) =>
  call<LastResortBundle>('gridex_last_resort_read_v1', { ...scope(actor), p_case_id: caseId })
const readPoint = (actor: LastResortActor, reference: string) =>
  call<LastResortBundle>('gridex_last_resort_read_v1', { ...scope(actor), p_point_reference: reference })

function nextAction(review: LastResortReview) {
  return review.reasons.length
    ? review.reasons.map(reason => LAST_RESORT_REASONS[reason]).join(' ')
    : LAST_RESORT_EFFECT_LABELS[review.effect]
}

export type OpenLastResortCase = {
  pointReference: string
  kind: LastResortKind
  section: 26 | 27 | null
  day: string
  basis: LastResortState['basis']
  sourceMessageId: string | null
  dateDecision?: string
  forecast: LastResortState['forecast']
  gridAgreementReference?: string | null
  creditCondition?: LastResortState['creditCondition']
  compensationReference: string | null
  notifyingGridOwnerId: string | null
  responsibleUserId: string
  dueOn: string
}

// NY.51 och NY.52. Ett påbörjat övertagande får slutföras efter rollens slut.
// Den första prövningen för varje ny anmälan sker mot den historiska rollen.
async function checkTakeover(actor: LastResortActor, state: LastResortState, context: LastResortContext) {
  if (state.kind !== 'takeover' || state.review.effect === 'none') return
  const message = state.basis.source === 'ediel' ? state.basis.reference.toLowerCase() : null
  if (!message && !['email', 'letter', 'portal'].includes(state.basis.source)) throw new LastResortError('last_resort_basis_invalid')
  if (!message && state.review.effect !== 'takeover') return
  const status = await call<{ enabled: boolean, documentDay: string | null, startDay: string | null }>(
    'gridex_last_resort_takeover_v1', {
      ...scope(actor), p_metering_point_id: context.point.id, p_environment: state.environment,
      p_grid_owner_id: state.notifyingGridOwnerId, p_grid_area: state.gridAreaCode, p_day: state.day, p_message_id: message,
    })
  if (message) {
    if (!status?.documentDay || !status.startDay) throw new LastResortError('last_resort_notice_invalid')
    if (status.documentDay !== state.day) throw new LastResortError('last_resort_notice_day')
    if (status.startDay !== state.day && !state.dateDecision?.trim()) throw new LastResortError('last_resort_date_decision')
    state.noticeStartDay = status.startDay
  }
  if (state.review.effect === 'takeover' && status?.enabled !== true) {
    state.review = { ...state.review, effect: 'urgent', reasons: ['role_inactive'] }
  }
}

// NY.50. Betalningsvillkoret avgör aldrig om kunden får välja avtal.
async function checkRequestRole(actor: LastResortActor, state: LastResortState, context: LastResortContext) {
  if (state.kind !== 'request') return
  if (state.creditCondition && !['none','security','advance'].includes(state.creditCondition)) {
    throw new LastResortError('last_resort_credit_condition_invalid')
  }
  if (state.review.effect !== 'deliver_on_request') return
  const link = context.links.find(row => row.id === state.review.linkSourceId)
  const enabled = link && await call<boolean>('last_resort_request_role_v1', {
    ...scope(actor), p_grid_owner_id:link.gridOwnerId, p_environment:state.environment, p_grid_area:state.gridAreaCode, p_day:state.day,
  })
  if (enabled !== true) state.review = { ...state.review, effect:'urgent', reasons:['request_role_inactive'] }
}

/** Registrerar en begäran eller anmälan. Samma händelse för samma punkt och dag ger samma ärende. */
export async function openLastResortCase(actor: LastResortActor, input: OpenLastResortCase): Promise<{ status: 'created' | 'existing'; caseId: string }> {
  const reviewedOn = today()
  if (input.day > reviewedOn) throw new LastResortError('last_resort_day_in_future')
  if (input.dueOn < reviewedOn) throw new LastResortError('last_resort_due_in_past')
  const context = await readPoint(actor, input.pointReference)
  const { environment } = context.company
  if (!toRuleEnvironment(environment)) throw new LastResortError('last_resort_environment_unknown')
  if (!context.point.direction) throw new LastResortError('last_resort_direction_unknown')
  if (!context.point.customerId) throw new LastResortError('last_resort_customer_missing')
  if (input.kind === 'request' && context.point.direction !== 'withdrawal') throw new LastResortError('last_resort_request_requires_consumption')
  if (input.kind === 'takeover' && (input.basis.source === 'ediel' ? input.basis.reference.toLowerCase() : null) !== input.sourceMessageId) {
    throw new LastResortError('last_resort_notice_invalid')
  }
  const caseId = randomUUID()
  const base: LastResortStateInput = {
    ...(input.sourceMessageId && input.dateDecision?.trim() ? { dateDecision: input.dateDecision.trim() } : {}),
    ...(input.kind === 'request' ? { gridAgreementReference:input.gridAgreementReference?.trim() || null,
      ...(input.creditCondition ? { creditCondition:input.creditCondition } : {}) } : {}),
    kind: input.kind, section: input.section, day: input.day, environment: environment as 'test' | 'production',
    direction: context.point.direction, gridAreaCode: context.point.gridAreaCode, basis: input.basis, forecast: input.forecast,
    compensationReference: input.compensationReference, notifyingGridOwnerId: input.notifyingGridOwnerId, choice: null,
    responsibleUserId: input.responsibleUserId, dueOn: input.dueOn, steps: {}, close: null,
  }
  const state: LastResortState = { ...base, review: reviewCase(caseId, base, context, reviewedOn) }
  await checkTakeover(actor, state, context)
  await checkRequestRole(actor, state, context)
  return call('gridex_last_resort_open_case_v1', {
    ...scope(actor),
    p_case: {
      caseId, meteringPointId: context.point.id, sourceMessageId: input.sourceMessageId, state,
      tasks: plannedTasks(state, context), nextAction: nextAction(state.review), nextActionDueAt: dueAt(state.dueOn),
    },
  })
}

type Event = 'last_resort_reviewed' | 'last_resort_choice' | 'last_resort_step' | 'last_resort_closed'
type Change = (state: LastResortState, bundle: LastResortBundle, reviewedOn: string) => Partial<Omit<LastResortState, 'review'>>

/** Läser, ändrar, prövar på nytt och sparar. Databasen avvisar ändringen om ärendet hunnit ändras. */
async function change(actor: LastResortActor, caseId: string, revision: number | null, event: Event, message: string,
  apply: Change, verify?: (state: LastResortState) => void) {
  const bundle = await readLastResortCase(actor, caseId)
  if (!bundle.case) throw new LastResortError('last_resort_case_not_found')
  const { revision: current, eventKey, review, ...stored } = bundle.case.state
  void eventKey
  if (revision !== null && revision !== current) throw new LastResortError('last_resort_revision_conflict')
  if (stored.close || ['resolved', 'cancelled', 'closed'].includes(bundle.case.status)) throw new LastResortError('last_resort_case_closed')
  const reviewedOn = today()
  const base: LastResortStateInput = {
    ...stored, gridAreaCode: gridAreaForEvent(stored, bundle), ...apply({ ...stored, review }, bundle, reviewedOn),
  }
  // NY.50. Använd ärendets eget ursprungliga val även efter senare omprövningar.
  const snapshot = event !== 'last_resort_choice' && base.kind === 'request' && base.choice?.offeredIds
    ? bundle.events.find(entry => entry.type === 'last_resort_choice' &&
      entry.payload.state?.choice?.offerId === base.choice?.offerId &&
      entry.payload.state?.choice?.selectedOn === base.choice?.selectedOn &&
      entry.payload.state?.choice?.reference === base.choice?.reference &&
      JSON.stringify(entry.payload.state?.choice?.offeredIds) === JSON.stringify(base.choice?.offeredIds))?.payload.state
    : undefined
  const state: LastResortState = { ...base, review: reviewCase(caseId, base, bundle, reviewedOn, snapshot?.review.decision) }
  await checkRequestRole(actor, state, bundle)
  if (review.effect !== 'takeover' || stored.notifyingGridOwnerId !== state.notifyingGridOwnerId || stored.gridAreaCode !== state.gridAreaCode) {
    await checkTakeover(actor, state, bundle)
  }
  verify?.(state)
  await call('gridex_last_resort_update_case_v1', {
    ...scope(actor), p_case_id: caseId, p_expected_revision: current,
    p_change: { state, tasks: plannedTasks(state, bundle), event, message, nextAction: nextAction(state.review), nextActionDueAt: dueAt(state.dueOn) },
  })
  return state
}

export type LastResortBasisChange = {
  forecast?: LastResortState['forecast']
  gridAgreementReference?: string | null
  creditCondition?: LastResortState['creditCondition']
  compensationReference?: string | null
  notifyingGridOwnerId?: string | null
  responsibleUserId?: string
  dueOn?: string
}

/** Ny prövning, med eller utan kompletterat underlag. Händelsedagen avgör vilken områdeskoppling som gäller. */
export function reviewStoredCase(actor: LastResortActor, caseId: string, revision: number | null, update: LastResortBasisChange = {}) {
  return change(actor, caseId, revision, 'last_resort_reviewed', 'Ärendet prövades på nytt.', (state, _bundle, reviewedOn) => {
    if (update.dueOn && update.dueOn !== state.dueOn && update.dueOn < reviewedOn) throw new LastResortError('last_resort_due_in_past')
    return update
  })
}

export function recordChoice(actor: LastResortActor, caseId: string, revision: number, choice: NonNullable<LastResortState['choice']>) {
  return change(actor, caseId, revision, 'last_resort_choice', 'Användarens val registrerades.', (state, bundle, reviewedOn) => {
    if (state.direction !== 'withdrawal' || !['deliver_on_request', 'takeover'].includes(state.review.effect)) throw new LastResortError('last_resort_choice_not_open')
    if (choice.selectedOn < state.day || choice.selectedOn > reviewedOn) throw new LastResortError('last_resort_choice_day_invalid')
    const offer = bundle.offers.find(row => row.id === choice.offerId)
    if (!offer || !isMarketedOn(offer, choice.selectedOn)) throw new LastResortError('last_resort_choice_not_marketed')
    if (state.kind !== 'request') return { choice }
    const offeredIds = bundle.offers.filter(row => isMarketedOn(row, choice.selectedOn)).map(row => row.id).sort()
    return { choice: { ...choice, offeredIds } }
  })
}

export type LastResortStepInput =
  | { step: 'takeover'; on: string; reference: string; brpReference: string }
  | { step: 'information'; on: string; reference: string; channel: string; termsOfferId: string | null; noticeDays: number | null; priceFixedForPeriod: boolean; contractBy: string | null }
  | { step: 'contractFollowUp'; on: string; reference: string; result: ContractFollowUpResult }

export function recordStep(actor: LastResortActor, caseId: string, revision: number, input: LastResortStepInput) {
  return change(actor, caseId, revision, 'last_resort_step', {
    takeover: 'Övertagandet registrerades.', information: 'Lämnad information registrerades.', contractFollowUp: 'Uppföljningen av avtalsuppmaningen registrerades.',
  }[input.step], (state, bundle, reviewedOn) => {
    if (state.review.effect !== 'takeover') throw new LastResortError('last_resort_step_invalid')
    if (state.steps[input.step]) throw new LastResortError('last_resort_step_recorded')
    if (input.on < state.day || input.on > reviewedOn) throw new LastResortError('last_resort_step_day_invalid')
    const steps: LastResortSteps = { ...state.steps }
    if (input.step === 'takeover') {
      if (!input.brpReference?.trim()) throw new LastResortError('last_resort_brp_reference')
      steps.takeover = { confirmedOn: input.on, reference: input.reference, brpReference: input.brpReference.trim() }
    } else if (input.step === 'contractFollowUp') {
      if (state.direction !== 'withdrawal' || !state.steps.information) throw new LastResortError('last_resort_step_invalid')
      if (input.on < state.steps.information.informedOn) throw new LastResortError('last_resort_step_day_invalid')
      steps.contractFollowUp = { followedUpOn: input.on, result: input.result, reference: input.reference }
    } else if (state.direction === 'injection') {
      steps.information = { informedOn: input.on, channel: input.channel, reference: input.reference }
    } else {
      const { termsOfferId, noticeDays, contractBy } = input
      if (!contractBy || contractBy <= input.on) throw new LastResortError('last_resort_contract_deadline_invalid')
      if (!termsOfferId || noticeDays === null) throw new LastResortError('last_resort_terms_missing')
      const invalid = reviewTakeoverTerms({
        offer: bundle.offers.find(row => row.id === termsOfferId), informedOn: input.on, noticeDays, priceFixedForPeriod: input.priceFixedForPeriod,
      })
      if (invalid) throw new LastResortError(invalid)
      steps.information = {
        informedOn: input.on, channel: input.channel, reference: input.reference, termsOfferId, noticeDays, priceFixedForPeriod: false, contractBy,
      }
    }
    return { steps }
  }, state => { if (state.review.effect !== 'takeover') throw new LastResortError('last_resort_sources_changed') })
}

export function closeCase(actor: LastResortActor, caseId: string, revision: number, close: { outcome: LastResortOutcome; note: string; contractId: string | null }) {
  return change(actor, caseId, revision, 'last_resort_closed', 'Ärendet avslutades.', () => ({ close }), state => {
    // Avslutet prövas mot ett färskt utfall, så att en ändrad områdeskoppling inte passerar.
    if (!allowedOutcomes(state).includes(close.outcome)) throw new LastResortError('last_resort_close_not_allowed')
    if (close.outcome === 'contract_started' && !close.contractId) throw new LastResortError('last_resort_contract_missing')
    if (close.outcome === 'contract_started' && !state.choice?.offeredIds?.includes(state.choice.offerId)) {
      throw new LastResortError('last_resort_offers_invalid')
    }
  })
}

export type AreaSourceInput = {
  kind: 'area_link' | 'publication'
  areaCode: string
  areaVersion: string
  gridOwnerId: string
  validFrom: string
  validUntil: string | null
  sourceReference: string
  publisher: string
  publishedOn: string | null
  retrievedOn: string | null
  pointReference: string | null
  gridAreaCode: string | null
  supplierName: string | null
  supplierOrgNumber: string | null
  supplierEdielId: string | null
}

export async function registerAreaSource(actor: LastResortActor, input: AreaSourceInput) {
  const { pointReference, ...source } = input
  const meteringPointId = pointReference ? (await readPoint(actor, pointReference)).point.id : null
  return call<{ status: 'created' | 'existing' }>('gridex_last_resort_register_source_v1', { ...scope(actor), p_source: { ...source, meteringPointId } })
}

const AUTOMATIC_REVIEW_LIMIT = 100

/**
 * Granskar eller återtar en områdesuppgift och prövar sedan de öppna ärenden som beror av den.
 * Ett ärende som inte kan prövas på nytt lämnas orört och räknas i svaret.
 */
export async function reviewAreaSource(actor: LastResortActor, sourceId: string, decision: 'approve' | 'withdraw', note: string) {
  const result = await call<{ status: string; caseIds: string[] }>('gridex_last_resort_review_source_v1', {
    ...scope(actor), p_source_id: sourceId, p_decision: decision, p_note: note,
  })
  // Taket håller åtgärden inom svarstiden. Resten prövas från ärendet och räknas som återstående.
  const batch = result.caseIds.slice(0, AUTOMATIC_REVIEW_LIMIT)
  let reviewed = 0
  let failed = result.caseIds.length - batch.length
  for (const caseId of batch) {
    try {
      await reviewStoredCase(actor, caseId, null)
      reviewed += 1
    } catch (error) {
      failed += 1
      console.error('last_resort_automatic_review_failed', { caseId, code: error instanceof LastResortError ? error.code : 'unexpected' })
    }
  }
  return { status: result.status, reviewed, failed }
}
