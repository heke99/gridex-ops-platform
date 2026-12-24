'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { isUuid } from '@/lib/validation/uuid'

export async function registerSwitchFollowUp(form: FormData) {
  const guard = await requireAdminActionAccess(['switching.write'])
  const value = (name:string) => String(form.get(name) ?? '').trim()
  const company = await assertCompanyAccessForGuard(value('company'), guard)
  const request = value('request')
  const kind = value('kind')
  const answer = kind === 'answer' ? value('answer') : null
  const received = ['waiting','monthly'].includes(kind) ? value('received') : null
  if (!isUuid(request) || !isUuid(value('original')) || !value('reference') ||
    (answer !== null && !isUuid(answer)) || received === '') throw new Error('Kontrollera referens, datum och meddelande.')
  const { error } = await reviewRpc('gridex_switch_follow_up_v1', {
    p_company:company, p_request:request, p_original:value('original'), p_actor:guard.userId,
    p_kind:kind, p_reference:value('reference'), p_received:received, p_answer:answer,
  })
  if (error) throw new Error('Kunde inte spara. Kontrollera bytets status, mottagningsdag och tillhörande svar.')
  revalidatePath('/admin/operations/switches/'+request)
}
