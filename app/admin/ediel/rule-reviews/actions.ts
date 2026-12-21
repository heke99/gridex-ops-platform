'use server'
// Handläggarens åtgärder i regelprövningarna: ta ansvar och avgöra.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { formText, requireRuleReviewActor, ruleReviewErrorCode } from '@/lib/ediel/reviews/ruleReviewAccess'
import { actOnRuleReview, type RuleReviewAction } from '@/lib/ediel/reviews/ruleReviewStore'

const PATH = '/admin/ediel/rule-reviews'

async function act(form: FormData, action: (actorUserId: string) => RuleReviewAction): Promise<never> {
  const actor = await requireRuleReviewActor()
  let error: string | null = null
  try {
    await actOnRuleReview(actor.companyId, actor.actorUserId, formText(form, 'review_id') ?? '', action(actor.actorUserId))
  } catch (cause) {
    error = ruleReviewErrorCode(cause)
  }
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=1`)
}

export async function takeRuleReviewAction(form: FormData) {
  await act(form, actorUserId => ({ action: 'assign', input: { responsibleUserId: actorUserId } }))
}

export async function resolveRuleReviewAction(form: FormData) {
  await act(form, () => ({ action: 'resolve', input: { note: formText(form, 'note') ?? '', reference: formText(form, 'reference') } }))
}
