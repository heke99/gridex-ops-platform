'use server'
// Sistahandsleverans (R44.3): registrera, pröva, följ upp och avsluta ärenden samt registrera
// och granska områdesuppgifter. Bolaget kommer från inloggningen, aldrig från formuläret, och
// databasen prövar behörigheten igen. Ingen åtgärd skickar något till kund eller marknad.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import {
  CONTRACT_FOLLOW_UP_RESULTS, isCalendarDate, LAST_RESORT_OUTCOMES, LAST_RESORT_WRITE_PERMISSIONS,
  type ContractFollowUpResult, type LastResortOutcome, type LastResortState,
} from '@/lib/ediel/lastResort/caseModel'
import {
  closeCase, readLastResortOptions, LastResortError, openLastResortCase, recordChoice, recordStep, registerAreaSource, reviewAreaSource, reviewStoredCase,
  type LastResortActor, type LastResortStepInput,
} from '@/lib/ediel/lastResort/caseService'
import { supabaseService } from '@/lib/supabase/service'
import { lastResortStart, parseSwedishAnnualKwh } from '@/lib/ediel/rulebook/lastResort'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { validUtiltsEdielIdentity } from '@/lib/ediel/utilts/headerIdentityGuide'
import { isValidSwedishOrganizationNumber } from '@/lib/identity/swedish'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { BASIS_SOURCES, LAST_RESORT_PATH } from './feedback'

const AREAS_PATH = `${LAST_RESORT_PATH}/areas`

async function actor(): Promise<LastResortActor> {
  const access = await requireAdminActionAccess({ allOf: LAST_RESORT_WRITE_PERMISSIONS })
  const companyId = await requireOperationalCompanyId(access.userId)
  if (access.companyId !== companyId) throw new Error('Välj rätt bolag för åtgärden.')
  return { companyId, actorUserId: access.userId }
}

function text(form: FormData, key: string, code: string, max = 500): string | null {
  const raw = form.get(key)
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value.length > max) throw new LastResortError(code)
  return value || null
}
function required(form: FormData, key: string, code: string, max = 500): string {
  const value = text(form, key, code, max)
  if (!value) throw new LastResortError(code)
  return value
}
function date(form: FormData, key: string, code: string): string {
  const value = required(form, key, code)
  if (!isCalendarDate(value)) throw new LastResortError(code)
  return value
}
function optionalDate(form: FormData, key: string, code: string): string | null {
  return text(form, key, code) ? date(form, key, code) : null
}
function uuid(form: FormData, key: string, code: string): string {
  const value = required(form, key, code)
  if (!UUID_PATTERN.test(value)) throw new LastResortError(code)
  return value.toLowerCase()
}
function optionalUuid(form: FormData, key: string, code: string): string | null {
  return text(form, key, code) ? uuid(form, key, code) : null
}

function forecast(form: FormData): LastResortState['forecast'] {
  const code = 'last_resort_forecast_invalid'
  const [amount, source, reference] = ['forecast_kwh', 'forecast_source', 'forecast_reference'].map(key => text(form, key, code, 200))
  if (!amount && !source && !reference) return null
  const kwh = parseSwedishAnnualKwh(amount ?? '')
  if (kwh === null || !source || !reference) throw new LastResortError(code)
  return { kwh, source, reference }
}

function caseTarget(form: FormData) {
  const caseId = uuid(form, 'case_id', 'last_resort_case_not_found')
  const revision = Number(required(form, 'revision', 'last_resort_revision_conflict', 10))
  if (!Number.isSafeInteger(revision) || revision < 1) throw new LastResortError('last_resort_revision_conflict')
  return { caseId, revision }
}

/** Kör åtgärden och visar resultatet. redirect() kastar och ligger därför utanför try. */
async function finish(form: FormData, fallback: string, work: () => Promise<{ path: string; ok: string }>): Promise<never> {
  let target: string
  try {
    const { path, ok } = await work()
    target = `${path}?ok=${ok}`
  } catch (error) {
    if (!(error instanceof LastResortError)) console.error('last_resort_action_failed', error)
    const caseId = form.get('case_id')
    const path = typeof caseId === 'string' && UUID_PATTERN.test(caseId) ? `${LAST_RESORT_PATH}/${caseId}` : fallback
    target = `${path}?error=${error instanceof LastResortError ? error.code : 'last_resort_failed'}`
  }
  revalidatePath(LAST_RESORT_PATH, 'layout')
  revalidatePath('/admin/operations/tasks')
  redirect(target)
}

function requestEvidence(form: FormData) {
  const values: Pick<LastResortState, 'gridAgreementReference' | 'creditCondition'> = {}
  if (form.has('grid_agreement_reference')) {
    values.gridAgreementReference = text(form, 'grid_agreement_reference', 'last_resort_grid_agreement_required')
  }
  const condition = text(form, 'credit_condition', 'last_resort_credit_condition_invalid')
  if (condition !== null) {
    if (condition !== 'none' && condition !== 'security' && condition !== 'advance') {
      throw new LastResortError('last_resort_credit_condition_invalid')
    }
    values.creditCondition = condition
  }
  return values
}

export async function openLastResortCaseAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, LAST_RESORT_PATH, async () => {
    const kinds = { request: null, takeover_26: 26, takeover_27: 27 } as const
    const event = required(form, 'event', 'last_resort_kind_invalid')
    if (!Object.hasOwn(kinds, event)) throw new LastResortError('last_resort_kind_invalid')
    const section = kinds[event as keyof typeof kinds]
    const source = required(form, 'basis_source', 'last_resort_basis_invalid')
    if (!Object.hasOwn(BASIS_SOURCES, source)) throw new LastResortError('last_resort_basis_invalid')
    if (section && !['ediel', 'email', 'letter', 'portal'].includes(source)) throw new LastResortError('last_resort_notice_source')
    const dateDecision = section && source === 'ediel' ? text(form, 'date_decision', 'last_resort_date_decision') : null
    const reference = required(form, 'basis_reference', 'last_resort_basis_invalid')
    if (source === 'ediel' && !UUID_PATTERN.test(reference)) throw new LastResortError('last_resort_message_not_in_company')
    const result = await openLastResortCase(by, {
      pointReference: required(form, 'point_reference', 'last_resort_point_not_found', 50),
      kind: section ? 'takeover' : 'request', section,
      day: date(form, 'day', 'last_resort_day_invalid'),
      basis: { source, reference },
      ...(dateDecision ? { dateDecision } : {}),
      sourceMessageId: source === 'ediel' ? reference.toLowerCase() : null,
      forecast: forecast(form),
      ...(!section ? requestEvidence(form) : {}),
      compensationReference: section ? null : text(form, 'compensation_reference', 'last_resort_basis_invalid'),
      notifyingGridOwnerId: section ? uuid(form, 'notifying_grid_owner_id', 'last_resort_notifier_missing') : null,
      responsibleUserId: uuid(form, 'responsible_user_id', 'last_resort_responsible_invalid'),
      dueOn: date(form, 'due_on', 'last_resort_due_invalid'),
    })
    return { path: `${LAST_RESORT_PATH}/${result.caseId}`, ok: result.status }
  })
}

/** Pröva igen. Fälten ersätter det sparade underlaget, som sidan visar som förifyllda värden. */
export async function reviewLastResortCaseAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, LAST_RESORT_PATH, async () => {
    const { caseId, revision } = caseTarget(form)
    await reviewStoredCase(by, caseId, revision, {
      forecast: forecast(form),
      ...requestEvidence(form),
      ...(form.has('compensation_reference') ? { compensationReference: text(form, 'compensation_reference', 'last_resort_basis_invalid') } : {}),
      ...(form.has('notifying_grid_owner_id') ? { notifyingGridOwnerId: uuid(form, 'notifying_grid_owner_id', 'last_resort_notifier_missing') } : {}),
      responsibleUserId: uuid(form, 'responsible_user_id', 'last_resort_responsible_invalid'),
      dueOn: date(form, 'due_on', 'last_resort_due_invalid'),
    })
    return { path: `${LAST_RESORT_PATH}/${caseId}`, ok: 'reviewed' }
  })
}

export async function recordLastResortChoiceAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, LAST_RESORT_PATH, async () => {
    const { caseId, revision } = caseTarget(form)
    await recordChoice(by, caseId, revision, {
      offerId: uuid(form, 'offer_id', 'last_resort_choice_invalid'),
      selectedOn: date(form, 'selected_on', 'last_resort_choice_invalid'),
      reference: required(form, 'reference', 'last_resort_choice_invalid'),
    })
    return { path: `${LAST_RESORT_PATH}/${caseId}`, ok: 'choice' }
  })
}

function stepInput(form: FormData): LastResortStepInput {
  const code = 'last_resort_information_invalid'
  const step = form.get('step')
  const on = date(form, 'on', 'last_resort_step_day_invalid')
  const reference = required(form, 'reference', code)
  if (step === 'takeover') return {
    step, on, reference, brpReference: required(form, 'brp_reference', 'last_resort_brp_reference'),
  }
  if (step === 'contractFollowUp') {
    const result = required(form, 'result', code)
    if (!Object.hasOwn(CONTRACT_FOLLOW_UP_RESULTS, result)) throw new LastResortError(code)
    return { step, on, reference, result: result as ContractFollowUpResult }
  }
  if (step !== 'information') throw new LastResortError('last_resort_step_invalid')
  const notice = text(form, 'notice_days', 'last_resort_terms_missing', 3)
  if (notice && !/^\d{1,3}$/.test(notice)) throw new LastResortError('last_resort_terms_missing')
  return {
    step, on, reference, channel: required(form, 'channel', code, 100),
    termsOfferId: optionalUuid(form, 'terms_offer_id', 'last_resort_terms_missing'),
    noticeDays: notice ? Number(notice) : null,
    // Bara ett uttryckligt nej godtas. Utan svar räknas priset som bundet.
    priceFixedForPeriod: form.get('price_fixed') !== 'no',
    contractBy: optionalDate(form, 'contract_by', 'last_resort_contract_deadline_invalid'),
  }
}

export async function recordLastResortStepAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, LAST_RESORT_PATH, async () => {
    const { caseId, revision } = caseTarget(form)
    await recordStep(by, caseId, revision, stepInput(form))
    return { path: `${LAST_RESORT_PATH}/${caseId}`, ok: 'step' }
  })
}

export async function closeLastResortCaseAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, LAST_RESORT_PATH, async () => {
    const { caseId, revision } = caseTarget(form)
    const outcome = required(form, 'outcome', 'last_resort_close_not_allowed')
    if (!Object.hasOwn(LAST_RESORT_OUTCOMES, outcome)) throw new LastResortError('last_resort_close_not_allowed')
    await closeCase(by, caseId, revision, {
      outcome: outcome as LastResortOutcome,
      note: required(form, 'note', 'last_resort_note_required', 1000),
      contractId: outcome === 'contract_started' ? uuid(form, 'contract_id', 'last_resort_contract_missing') : null,
    })
    return { path: `${LAST_RESORT_PATH}/${caseId}`, ok: 'closed' }
  })
}

export async function registerLastResortAreaSourceAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, AREAS_PATH, async () => {
    const code = 'last_resort_source_invalid'
    const kind = form.get('kind')
    if (kind !== 'area_link' && kind !== 'publication') throw new LastResortError(code)
    const publication = kind === 'publication'
    const validFrom = date(form, 'valid_from', code)
    const openEnded = form.get('open_ended') === 'yes'
    const validUntil = optionalDate(form, 'valid_until', code)
    // Källan ska ange antingen en slutdag eller uttryckligen att uppgiften gäller tills vidare.
    if (openEnded === (validUntil !== null) || (validUntil !== null && validUntil <= validFrom)) throw new LastResortError(code)
    const publishedOn = publication ? date(form, 'published_on', code) : optionalDate(form, 'published_on', code)
    const retrievedOn = publication ? date(form, 'retrieved_on', code) : optionalDate(form, 'retrieved_on', code)
    if (publishedOn && retrievedOn && publishedOn > retrievedOn) throw new LastResortError(code)
    const orgNumber = publication ? required(form, 'supplier_org_number', code, 20) : null
    const edielId = publication ? required(form, 'supplier_ediel_id', code, 10) : null
    if (orgNumber && !isValidSwedishOrganizationNumber(orgNumber)) throw new LastResortError(code)
    if (edielId && !validUtiltsEdielIdentity(edielId)) throw new LastResortError(code)
    const result = await registerAreaSource(by, {
      kind, validFrom, validUntil, publishedOn, retrievedOn,
      areaCode: required(form, 'area_code', code, 100),
      areaVersion: required(form, 'area_version', code, 100),
      gridOwnerId: uuid(form, 'grid_owner_id', code),
      sourceReference: required(form, 'source_reference', code),
      publisher: required(form, 'publisher', code, 200),
      pointReference: publication ? null : required(form, 'point_reference', 'last_resort_point_not_found', 50),
      gridAreaCode: publication ? null : required(form, 'grid_area_code', code, 35),
      supplierName: publication ? required(form, 'supplier_name', code, 200) : null,
      supplierOrgNumber: orgNumber?.replace(/\D/g, '').slice(-10) ?? null,
      supplierEdielId: edielId,
    })
    return { path: AREAS_PATH, ok: `source_${result.status}` }
  })
}

export async function reviewLastResortAreaSourceAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, AREAS_PATH, async () => {
    const decision = form.get('decision')
    if (decision !== 'approve' && decision !== 'withdraw') throw new LastResortError('last_resort_source_invalid')
    const result = await reviewAreaSource(by, uuid(form, 'source_id', 'last_resort_source_not_found'), decision,
      required(form, 'note', 'last_resort_note_required', 1000))
    return { path: AREAS_PATH, ok: result.failed ? 'source_reviewed_partly' : 'source_reviewed' }
  })
}

export async function saveLastResortRoleAction(form: FormData): Promise<void> {
  const by = await actor()
  await finish(form, AREAS_PATH, async () => {
    const code = 'last_resort_role_invalid'
    const id = optionalUuid(form,'role_id',code)
    const mode = required(form,'mode',code)
    if (!['enabled','disabled','never'].includes(mode)) throw new LastResortError(code)
    const validFrom = date(form,'valid_from',code)
    const validUntil = optionalDate(form,'valid_until',code)
    if (validFrom < lastResortStart) throw new LastResortError('last_resort_role_too_early')
    if (validUntil && validUntil <= validFrom) throw new LastResortError(code)
    const gridAreas = [...new Set(String(form.get('grid_areas') ?? '').split(/[\s,]+/).filter(Boolean))]
    if (!gridAreas.length || gridAreas.some(area => !/^[A-Z0-9]{3}$/.test(area))) throw new LastResortError(code)
    const publicationId = optionalUuid(form,'publication_id',code)
    const gridOwnerId = uuid(form,'grid_owner_id',code)
    const sourceReference = required(form,'source_reference',code)
    const mandateReference = text(form,'mandate_reference',code)
    const channel = text(form,'channel',code)
    if (mode === 'enabled' && !publicationId) throw new LastResortError('last_resort_role_publication')
    if (mode === 'never' && (publicationId || form.get('confirmed_never') !== 'yes')) {
      throw new LastResortError('last_resort_role_confirmation')
    }
    if ((mode === 'enabled' && !channel) || (channel && !['written','z26'].includes(channel)) ||
        (channel === 'z26' && form.get('confirmed_z26') !== 'yes')) throw new LastResortError('last_resort_role_channel')
    const { company } = await readLastResortOptions(by)
    if (company.id !== by.companyId || !['production','test'].includes(company.environment ?? '')) {
      throw new LastResortError('last_resort_environment_unknown')
    }
    const { error } = await supabaseService.rpc('gridex_last_resort_set_role_v1', {
      p_company_id:by.companyId, p_actor_user_id:by.actorUserId, p_environment:company.environment,
      p_role:{ ...(id ? {id} : {}), publicationId, gridOwnerId, gridAreas, validFrom, validUntil,
        sourceReference, mode, channel, ...(mandateReference ? {mandateReference} : {}) },
    })
    if (error) throw new LastResortError(/^last_resort_[a-z_]+$/.test(error.message) ? error.message : code)
    return {path:AREAS_PATH,ok:'role_saved'}
  })
}
