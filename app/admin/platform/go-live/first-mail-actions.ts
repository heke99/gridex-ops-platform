'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { approveFirstMail, type FirstMailChannel } from '@/lib/email/firstMailApproval'
import { isUuid } from '@/lib/validation/uuid'

/** Ägarens ja till ett bestämt mejl. Databasen prövar ägaren och mejlets innehåll och lägger det i kö. */
export async function approveFirstMailAction(companyId: string, channel: FirstMailChannel, id: string, binding: string, basis: string, form: FormData) {
  if (!isUuid(companyId)) throw Error('first_mail_company_required')
  const scope = await requireCompanyScopedActionAccess(companyId, { allOf: ['switching.read', 'switching.write'] })
  if (scope.companyId !== companyId) throw Error('first_mail_access_denied')
  if (scope.isPlatformAdmin) await requirePlatformAdminActionAccess()
  const path = scope.isPlatformAdmin ? '/admin/platform/go-live/' + companyId : '/admin/operations/switches'
  let outcome: 'mejl-godkant' | 'mejl-stoppat' | 'mejl-oklart' = 'mejl-oklart'
  try {
    const choices = form.getAll('first_mail')
    outcome = await approveFirstMail(companyId, channel, id, binding, basis, choices.length === 1 && choices[0] === 'approve') === 'queued' ? 'mejl-godkant' : 'mejl-stoppat'
  } catch {
    // Svaret kan ha försvunnit efter att beslutet sparades. Sidan läser om vad som gäller.
  }
  revalidatePath(path)
  redirect(path + '?beslut=' + outcome + '#forsta-mejlet')
}
