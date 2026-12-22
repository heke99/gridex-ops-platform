'use server'

// G2-VILLKORSANDRING: registrera ett särskilt meddelande om villkorsändring.
// Bolagets administratör; registreringen spärras utan skäl, uppsägningsrätt
// eller rätt framförhållning (SFS 2026:1281 12 kap. 17 §).
import { userFacingMessage } from '@/lib/http/userMessage'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { swedishLongDate } from '@/lib/contract-renewals/facts'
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
      noticeWasSent: formData.get('notice_was_sent') === 'yes',
      companyId, contractId, noticeSentOn, effectiveOn, channel,
      reason: text(formData, 'reason'), terminationRightStated: formData.get('termination_right_stated') === 'yes',
      noticeReference: text(formData, 'notice_reference'), actorUserId: context.userId,
    })
    target = `${PAGE}?company=${companyId}&status=ok&message=${encodeURIComponent('Meddelandet är registrerat som skickat av bolaget. Systemet har inte skickat något till kunden.')}`
  } catch (error) {
    const message = termsChangeErrorMessage(error)
    target = `${PAGE}?${isUuid(companyId) ? `company=${companyId}&` : ''}status=error&message=${encodeURIComponent(message)}`
  }
  redirect(target)
}

const TERMS_CHANGE_GAPS: Record<string, string> = {
  for_kort_framforhallning: 'meddelandet skickas för sent före ändringen',
  sarskilt_meddelande_saknas: 'ett särskilt meddelande till kunden',
  skal_saknas: 'skälet till ändringen',
  uppsagningsratt_saknas: 'uppgift om kundens rätt att säga upp avtalet',
  referens_saknas: 'meddelandets referens, så att det går att hitta igen',
}

function termsChangeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message.startsWith('terms_change_notice_invalid:')) {
    const [list, earliest, customer] = message.slice('terms_change_notice_invalid:'.length).split(';')
    const gaps = list.split(',').filter(Boolean)
    const late = gaps.includes('for_kort_framforhallning') && /^\d{4}-\d{2}-\d{2}$/.test(earliest ?? '')
      ? ` Ändringen kan tidigast gälla från ${swedishLongDate(earliest)} (${customer === 'business' ? 'företag: två veckor' : 'privatkund: två månader'} efter att meddelandet skickades).` : ''
    return `Villkorsändringen uppfyller inte kraven: ${gaps.map((gap) => TERMS_CHANGE_GAPS[gap] ?? 'en uppgift saknas').join(', ')}.${late}`
  }
  return userFacingMessage(error, {
    context: 'terms_change_action',
    fallback: 'Registreringen misslyckades.',
    known: {
      terms_change_contract_not_found: 'Avtalet finns inte i valt bolag.',
      terms_change_notice_not_sent: 'Bekräfta att meddelandet är skickat till kunden. Systemet skickar det inte.',
      terms_change_notice_date_in_future: 'Dagen meddelandet skickades kan inte ligga i framtiden. Skicka meddelandet först och registrera det sedan.',
    },
  })
}
