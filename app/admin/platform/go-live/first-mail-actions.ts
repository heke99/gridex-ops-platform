'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { approveFirstMail, type FirstMailChannel } from '@/lib/email/firstMailApproval'
import { assignFirstSendOwner } from '@/lib/email/firstSendOwner'
import { isUuid } from '@/lib/validation/uuid'

/** Ägarens ja till ett bestämt mejl. Databasen prövar ägaren och mejlets innehåll och lägger det i kö. */
export async function approveFirstMailAction(companyId: string, channel: FirstMailChannel, id: string, binding: string, basis: string, form: FormData) {
  if (!isUuid(companyId)) throw Error('first_mail_company_required')
  const scope = await requireCompanyScopedActionAccess(companyId, { allOf: ['switching.read', 'switching.write'] })
  if (scope.companyId !== companyId) throw Error('first_mail_access_denied')
  if (scope.isPlatformAdmin) await requirePlatformAdminActionAccess()
  const path = scope.isPlatformAdmin ? '/admin/platform/go-live/' + companyId : '/admin/operations/switches'
  let outcome: 'mejl-godkant' | 'mejl-sparat' | 'mejl-stoppat' | 'mejl-oklart' = 'mejl-oklart'
  try {
    const choices = form.getAll('first_mail')
    const saved = await approveFirstMail(companyId, scope.userId, channel, id, binding, basis, choices.length === 1 && choices[0] === 'approve')
    outcome = ({ queued: 'mejl-godkant', saved: 'mejl-sparat', held: 'mejl-stoppat' } as const)[saved]
  } catch {
    // Beslutet är inte sparat, eller så gick det inte att läsa om det. Sidan visar vad som gäller.
  }
  revalidatePath(path)
  redirect(path + '?beslut=' + outcome + '#forsta-mejlet')
}

/** En superadmin utser vem i bolaget som godkänner det första mejlet och den första anmälan. */
export async function assignFirstSendOwnerAction(companyId: string, form: FormData) {
  if (!isUuid(companyId)) throw Error('first_send_owner_company_required')
  await requirePlatformAdminActionAccess()
  const path = '/admin/platform/go-live/' + companyId
  let outcome = 'utsedd-oklar'
  try {
    const picked = form.getAll('owner_membership').map(String)
    outcome = await assignFirstSendOwner(companyId, picked.length === 1 ? picked[0] : '') === 'assigned' ? 'utsedd-sparad' : 'utsedd-samma'
  } catch {
    // Sidan läser om vem som är utsedd.
  }
  revalidatePath(path)
  redirect(path + '?beslut=' + outcome + '#godkannare')
}
