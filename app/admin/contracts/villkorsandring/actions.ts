'use server'

// G2-VILLKORSANDRING: registrera ett särskilt meddelande om villkorsändring.
// Bolagets administratör; registreringen spärras utan skäl, uppsägningsrätt
// eller rätt framförhållning (SFS 2026:1281 12 kap. 17 §).
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { registerTermsChangeNotice } from '@/lib/customer-legal/termsChange'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/contracts/villkorsandring'
const text = (formData: FormData, key: string) => {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}
const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''

export async function registerTermsChangeNoticeAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let target: string
  try {
    if (!isUuid(companyId)) throw new Error('Välj bolag.')
    const context = await requireCompanyScopedActionAccess(companyId)
    const contractId = text(formData, 'contract_id')
    if (!isUuid(contractId)) throw new Error('Ange avtalets id.')
    const channel = text(formData, 'channel')
    if (channel !== 'email' && channel !== 'post' && channel !== 'portal') throw new Error('Välj kanal.')
    const noticeSentOn = day(text(formData, 'notice_sent_on'))
    const effectiveOn = day(text(formData, 'effective_on'))
    if (!noticeSentOn || !effectiveOn) throw new Error('Ange datum som ÅÅÅÅ-MM-DD.')
    await registerTermsChangeNotice({
      companyId, contractId, noticeSentOn, effectiveOn, channel,
      reason: text(formData, 'reason'), terminationRightStated: formData.get('termination_right_stated') === 'yes',
      noticeReference: text(formData, 'notice_reference'), actorUserId: context.userId,
    })
    target = `${PAGE}?company=${companyId}&status=ok&message=${encodeURIComponent('Villkorsändringen är registrerad.')}`
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Registreringen misslyckades.'
    target = `${PAGE}?${isUuid(companyId) ? `company=${companyId}&` : ''}status=error&message=${encodeURIComponent(message)}`
  }
  redirect(target)
}
