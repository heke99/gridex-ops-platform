'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { assessTransportReview } from '@/lib/ediel/operations/transportReview'

export async function registerReview(company:string, prior:string|null, form:FormData) {
  const guard = await requireCompanyOperationalActionAccess(company,{allOf:['communication.write']})
  if (guard.companyId !== company) throw new Error('Välj samma bolag igen.')
  const reference = String(form.get('reference') ?? '').trim()
  const environment = form.get('environment')
  if (!['production','test'].includes(String(environment)) || !/^[A-Za-z0-9._:-]{3,200}$/.test(reference))
    throw new Error('Ange miljö och referens till underlaget.')
  const review = assessTransportReview(form)
  const {error} = await reviewRpc('gridex_transport_review_v1', {
    p_company:company, p_actor:guard.userId, p_data:{...review,reference,environment,prior},
  })
  if (error) throw new Error('Kontrollen sparades inte. Kontrollera bolag, miljö och valt ärende.')
  revalidatePath('/admin/ediel/transportkontroller')
  redirect('/admin/ediel/transportkontroller')
}
