// Huvudplan H35 — F010
// Villkorsändringens felruta visar vanlig svenska, aldrig koder eller databastext.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ register: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess: async () => ({ userId: 'staff-1' }) }))
vi.mock('@/lib/customer-legal/termsChange', () => ({ registerTermsChangeNotice: io.register }))

import { registerTermsChangeNoticeAction } from '@/app/admin/contracts/villkorsandring/actions'

const company = '00000000-0000-4000-8000-000000000001'
function form() {
  const f = new FormData()
  f.set('company_id', company); f.set('contract_id', '00000000-0000-4000-8000-000000000002'); f.set('channel', 'email')
  f.set('notice_sent_on', '2027-01-01'); f.set('effective_on', '2027-03-15')
  return f
}
async function shownMessage(): Promise<string> {
  try { await registerTermsChangeNoticeAction(form()) } catch (error) {
    const target = (error as Error).message.replace('REDIRECT:', '')
    return new URL(target, 'http://x').searchParams.get('message') ?? ''
  }
  throw new Error('no redirect')
}

beforeEach(() => { io.register.mockReset() })

describe('registerTermsChangeNoticeAction messages', () => {
  it('names the missing legal requirements in Swedish', async () => {
    io.register.mockRejectedValue(new Error('terms_change_notice_invalid:skal_saknas,uppsagningsratt_saknas'))
    expect(await shownMessage()).toBe('Villkorsändringen uppfyller inte kraven: skälet till ändringen, uppgift om kundens rätt att säga upp avtalet.')
  })

  it('says the first possible day when the notice was sent too late', async () => {
    io.register.mockRejectedValue(new Error('terms_change_notice_invalid:for_kort_framforhallning;2027-03-01;consumer'))
    expect(await shownMessage()).toContain('Ändringen kan tidigast gälla från 1 mars 2027 (privatkund: två månader efter att meddelandet skickades).')
    io.register.mockRejectedValue(new Error('terms_change_notice_invalid:for_kort_framforhallning;2027-01-15;business'))
    expect(await shownMessage()).toContain('15 januari 2027 (företag och föreningar: två veckor efter')
  })

  it('never claims that the system sent the notice', async () => {
    io.register.mockResolvedValue('id')
    expect(await shownMessage()).toBe('Meddelandet är registrerat som skickat av bolaget. Systemet har inte skickat något till kunden. Ange det nya priset nedan om priset ändras.')
    expect(io.register).toHaveBeenLastCalledWith(expect.objectContaining({ noticeWasSent: false }))
    io.register.mockRejectedValue(new Error('terms_change_notice_not_sent'))
    expect(await shownMessage()).toBe('Bekräfta att meddelandet är skickat till kunden. Systemet skickar det inte.')
  })

  it('explains a contract outside the chosen company', async () => {
    io.register.mockRejectedValue(new Error('terms_change_contract_not_found'))
    expect(await shownMessage()).toBe('Avtalet finns inte i valt bolag.')
  })

  it('never shows database text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    io.register.mockRejectedValue(Object.assign(new Error('new row violates row-level security policy for table "customer_legal_records"'), { code: '42501' }))
    expect(await shownMessage()).toBe('Registreringen misslyckades.')
    log.mockRestore()
  })
})
