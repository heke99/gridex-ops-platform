'use server'
// Handläggarens åtgärder i regelprövningarna: ta ansvar, registrera underlag och avgöra.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z, ZodError } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formText, requireRuleReviewActor, ruleReviewErrorCode } from '@/lib/ediel/reviews/ruleReviewAccess'
import { projectSupplyEndFollowup } from '@/lib/ediel/flows/supplyEndFollowup'
import { actOnRuleReview, readRuleReview, reviewRpc, type OpenRuleReview, type RuleReviewAction } from '@/lib/ediel/reviews/ruleReviewStore'
import { documentRegulationRecheck, REGULATION_SOURCE_RULE } from '@/lib/ediel/operations/regulationSourceReview'
import { documentSharingStartReceipt } from '@/lib/ediel/operations/sharingStartReviews'
import { recordSystemCertificateIssue, SYSTEM_CERTIFICATE_RULE } from '@/lib/ediel/operations/systemCertificateReviews'
import { documentMeteringReview } from '@/lib/metering/meteringDeadlineReviews'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PATH = '/admin/ediel/rule-reviews'

async function run(work: (actor: { companyId: string, actorUserId: string }) => Promise<unknown>): Promise<never> {
  const actor = await requireRuleReviewActor()
  let error: string | null = null
  try {
    await work(actor)
  } catch (cause) {
    error = cause instanceof ZodError ? 'ediel_rule_review_invalid' : ruleReviewErrorCode(cause)
  }
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=1`)
}

const act = (form: FormData, action: (actorUserId: string) => RuleReviewAction) => run(({ companyId, actorUserId }) =>
  actOnRuleReview(companyId, actorUserId, formText(form, 'review_id') ?? '', action(actorUserId)))

export async function takeRuleReviewAction(form: FormData) {
  await act(form, actorUserId => ({ action: 'assign', input: { responsibleUserId: actorUserId } }))
}

// Bara id och handläggarens skäl kommer från formuläret. Bolag och aktör
// kommer från sessionen. Databasen läser rätt original och prövar det på nytt.
export async function reviewHeldEndingAction(form: FormData) {
  await run(async ({ companyId, actorUserId }) => {
    const { data, error } = await reviewRpc('gridex_ediel_review_held_ending_v1', {
      p_company_id: companyId, p_actor_user_id: actorUserId, p_review_id: formText(form, 'review_id'), p_note: formText(form, 'note'),
    })
    if (error) throw error
    const receipt = data as { result?: string; messageCode?: string; effectId?: string } | null
    const result = receipt?.result
    if (result === 'held') throw new Error('ediel_rule_review_ending_held')
    if ((result !== 'applied' && result !== 'unchanged') || !receipt?.effectId || !isUuid(receipt.effectId)
      || (receipt.messageCode !== 'Z05' && receipt.messageCode !== 'Z15')) throw new Error('ediel_rule_review_failed')
    // Uppföljningen kräver ett redan sparat kvitto och körs därför efter anropet.
    if (receipt.messageCode === 'Z05') {
      try { await projectSupplyEndFollowup({ actorUserId, companyId, effectReceiptId: receipt.effectId }) }
      catch { throw new Error('ediel_rule_review_ending_followup') }
    }
  })
}

export async function resolveRuleReviewAction(form: FormData) {
  await run(async ({ companyId, actorUserId }) => {
    const reviewId = formText(form, 'review_id') ?? ''
    // Ett beslut i fritext styrker inte föreskriften. Där krävs en registrerad kontroll mot Ei.
    if ((await readRuleReview(companyId, reviewId))?.rule_id === REGULATION_SOURCE_RULE) throw new Error('ediel_rule_review_recheck_required')
    await actOnRuleReview(companyId, actorUserId, reviewId, { action: 'resolve', input: { note: formText(form, 'note') ?? '', reference: formText(form, 'reference') } })
  })
}

const lines = (form: FormData, key: string) => (formText(form, key) ?? '').split('\n').map(line => line.trim()).filter(Boolean)
const amount = (form: FormData, key: string) => { const value = formText(form, key); return value === null ? null : Number(value.replace(',', '.')) }
/** Svensk lokal tid ur formuläret. En ogiltig eller tvetydig tid avvisas. */
const at = (value: string | null) => value === null ? null : stockholmDateTimeInputToUtc(value, null)

function documentation(form: FormData, ruleId: string): unknown {
  const reference = formText(form, 'reference')
  switch (ruleId) {
    case 'M01': case 'M02': return { availableOn: formText(form, 'available_on'), reference }
    case 'M05': return { visit: { yes: true, no: false }[formText(form, 'visit') ?? ''], fuse: amount(form, 'fuse'), reference }
    case 'M03': return { reading: formText(form, 'reading'), missedAt: at(formText(form, 'missed_at')), occasions: lines(form, 'occasions').map(at),
      calendarComplete: form.get('calendar_complete') === 'yes', reference }
    case 'M13': return { preliminaryAt: at(formText(form, 'preliminary_at')), reference }
    case REGULATION_SOURCE_RULE: return { checkedAt: at(formText(form, 'checked_at')), transfer: formText(form, 'transfer'),
      applicable: { yes: true, no: false }[formText(form, 'applicable') ?? ''], amendment: formText(form, 'amendment'), reference }
    case SYSTEM_CERTIFICATE_RULE: return { issuedOn: formText(form, 'issued_on'), reference }
    case 'Sak.S07': return { k02: at(formText(form, 'k02')), reference }
    case 'M08': {
      const energy = amount(form, 'energy_amount')
      return { detectedOn: formText(form, 'detected_on'), reviewOn: formText(form, 'review_on'), rationale: formText(form, 'rationale'), cause: formText(form, 'cause'),
        energy: energy === null ? null : { amount: energy, unit: formText(form, 'energy_unit'), basis: formText(form, 'energy_basis'), methodReference: formText(form, 'energy_method') },
        // Perioden är seriens egen och läses ur databasen.
        from: null, until: null, affected: lines(form, 'affected'), reportMessageId: formText(form, 'report_message_id') }
    }
    default: throw new Error('ediel_rule_review_invalid')
  }
}

const reportOptions = z.array(z.strictObject({
  id: z.uuid(),
  received_at: z.iso.datetime({ offset: true }).nullable(),
})).max(100)

// Använd det inloggade kontot igen. En vald referens kan ha blivit
// otillgänglig efter att formuläret öppnades, till exempel vid ett avslutat uppdrag.
async function verifySelectedReport(companyId: string, review: OpenRuleReview, form: FormData) {
  const values = form.getAll('report_message_id')
  if (values.length > 1 || (values.length === 1 && typeof values[0] !== 'string')) throw new Error('ediel_rule_review_invalid')
  const id = formText(form, 'report_message_id')
  const previous = review.documentation?.reportMessageId ?? null
  if (id === null && previous === null) return
  if (values.length !== 1 || (id !== null && !isUuid(id))
    || (previous !== null && (typeof previous !== 'string' || !isUuid(previous)))
    || review.company_id !== companyId || review.status === 'resolved'
    || (review.environment !== 'test' && review.environment !== 'production')) throw new Error('ediel_rule_review_invalid')

  const client = await createSupabaseServerClient()
  const { data, error } = await client.rpc('gridex_m08_report_options_v1', {
    p_company_id: companyId, p_environment: review.environment,
  })
  const options = reportOptions.safeParse(data)
  if (error || !options.success || new Set(options.data.map(row => row.id)).size !== options.data.length)
    throw new Error('ediel_rule_review_failed')
  // Ett äldre val får inte försvinna när det faller utanför de 100 senaste.
  for (const reference of [previous, id]) {
    if (reference !== null && !options.data.some(row => row.id === reference)) {
      throw new Error('metering_error_report_not_in_company')
    }
  }
}

export async function documentRuleReviewAction(form: FormData) {
  await run(async actor => {
    const review: OpenRuleReview | null = await readRuleReview(actor.companyId, formText(form, 'review_id') ?? '')
    if (!review) throw new Error('ediel_rule_review_not_found')
    if (review.rule_id === 'M08') await verifySelectedReport(actor.companyId, review, form)
    let facts: unknown
    try { facts = documentation(form, review.rule_id) } catch { throw new Error('ediel_rule_review_invalid') }
    if (review.rule_id === SYSTEM_CERTIFICATE_RULE) {
      await recordSystemCertificateIssue({ ...actor, certificateId: review.subject_key.split(':')[0], issue: facts })
      return
    }
    if (review.rule_id === REGULATION_SOURCE_RULE) {
      await documentRegulationRecheck({ ...actor, review, documentation: facts })
      return
    }
    await (review.rule_id === 'Sak.S07' ? documentSharingStartReceipt : documentMeteringReview)({ ...actor, review, documentation: facts })
  })
}
