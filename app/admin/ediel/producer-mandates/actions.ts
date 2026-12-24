'use server'
// B.Q20 (R44.3 rad 286): mandat från elproducent och ansökan under manuell handläggning.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { ZodError } from 'zod'
import { applyForProducer, recordProducerProgress, registerProducerMandate, revokeProducerMandate } from '@/lib/ediel/operations/producerMandates'
import { formText, requireRuleReviewActor, ruleReviewErrorCode } from '@/lib/ediel/reviews/ruleReviewAccess'
import { openRuleReviews, reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'

const PATH = '/admin/ediel/producer-mandates'

async function run(work: (actor: { companyId: string, actorUserId: string }) => Promise<unknown>): Promise<never> {
  const actor = await requireRuleReviewActor()
  let error: string | null = null
  try {
    await work(actor)
  } catch (cause) {
    error = cause instanceof ZodError ? 'producer_mandate_invalid' : ruleReviewErrorCode(cause)
  }
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=1`)
}

export async function registerProducerMandateAction(form: FormData) {
  await run(({ companyId, actorUserId }) => {
    const [producerCustomerId, meteringPointId] = (formText(form, 'producer_point') ?? '').split(':')
    return registerProducerMandate({ companyId, actorUserId, mandate: {
      environment: formText(form, 'environment'), producerCustomerId, meteringPointId,
      operations: form.getAll('operations'), scopeDescription: formText(form, 'scope_description'),
      documentReference: formText(form, 'document_reference'), documentId: formText(form, 'document_id'),
      validFrom: formText(form, 'valid_from'), validTo: formText(form, 'valid_to'),
    } })
  })
}

export async function applyForProducerAction(form: FormData) {
  await run(actor => applyForProducer({ ...actor, mandateId: formText(form, 'mandate_id') ?? '', operation: formText(form, 'operation') ?? '',
    requestedOn: formText(form, 'requested_on') ?? '', responsibleUserId: null }))
}

export async function revokeProducerMandateAction(form: FormData) {
  await run(actor => revokeProducerMandate({ ...actor, mandateId: formText(form, 'mandate_id') ?? '', reference: formText(form, 'reference') ?? '' }))
}

export async function recordProducerProgressAction(form: FormData) {
  await run(async actor => {
    const reviewId = formText(form, 'review_id')
    // Ärendet läses på nytt ur databasen i det egna bolaget; bara id:t kommer från formuläret.
    const review = (await openRuleReviews(['B.Q20'], ['producer_application'], 500, actor.companyId)).find(row => row.id === reviewId)
    if (!review) throw new Error('producer_case_not_found')
    await recordProducerProgress({ ...actor, review, documentation: {
      gridContactedOn: formText(form, 'grid_contacted_on'), gridReference: formText(form, 'grid_reference'),
      gridAnsweredOn: formText(form, 'grid_answered_on'), followUpOn: formText(form, 'follow_up_on'),
    } })
  })
}

export async function setProducerHandlersAction(form: FormData) {
  await run(async ({ companyId, actorUserId }) => {
    const handlers = form.getAll('handlers')
    if (!handlers.length) throw new Error('producer_mandate_handlers_required')
    const { error } = await reviewRpc('gridex_set_producer_handlers_v1', {
      p_company_id: companyId, p_actor_user_id: actorUserId,
      p_mandate_id: formText(form, 'mandate_id'), p_handlers: handlers,
    })
    if (error) throw new Error(error.message)
  })
}
