import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { StaffText } from '@/components/admin/StaffText'
import { SwitchTechnicalDetail } from '@/components/admin/operations/SwitchTechnicalDetail'
import { BILATERAL_AGREEMENT_TEXT } from '@/lib/ediel/production/bilateralAgreements'
import { switchGateText } from '@/lib/ediel/production/switchGateText'
import { registeredBasisText } from '@/lib/ediel/production/registeredBasisText'
import { userFacingMessage } from '@/lib/http/userMessage'
import { PLAIN_FALLBACK, plainStaffText, TECHNICAL_WORDS } from '@/lib/ui/plainStaffText'

it.each([
  ['Kontrollera UTILTS-meddelandet', 'Kontrollera meddelandet med mätvärden'],
  ['Kontrollera kundens adress.', 'Kontrollera kundens adress.'],
  ['PRODAT Z03 stoppades: bolagets driftläge kunde inte läsas. Inget Z03 har skapats.', 'Anmälan stoppades: bolagets driftläge kunde inte läsas. Ingen anmälan har skapats.'],
  ['PRODAT Z09 APERAK payload snapshot', PLAIN_FALLBACK],
  ['company_id saknas', PLAIN_FALLBACK],
])('%s', (saved, shown) => { expect(plainStaffText(saved)).toBe(shown); expect(shown).not.toMatch(TECHNICAL_WORDS) })
it('bara superadmin får originalet i en hopfälld detalj', () => {
  const html = (technical: boolean) => renderToStaticMarkup(createElement(StaffText, { value: 'PRODAT Z09 APERAK route', technical }))
  expect(html(false)).not.toMatch(TECHNICAL_WORDS)
  expect(html(true)).toMatch(/<details[^>]*><summary[^>]*>Teknisk detalj<\/summary>.*PRODAT Z09 APERAK route/)
  expect(html(true)).not.toContain('<details open')
})
it('felmeddelanden byts mot vanliga ord och koden loggas', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const show = (message: string) => userFacingMessage(new Error(message), { context: 'prov', fallback: 'Försök igen.' })
  expect(show('Välj startdatum.')).toBe('Välj startdatum.')
  expect(log).not.toHaveBeenCalled()
  expect(show('Ingen canonical runtime för Z03')).toBe('Försök igen.')
  expect(log).toHaveBeenCalled()
  log.mockRestore()
})
it('handläggaren får veta vad som saknas', () => {
  expect(switchGateText({ details: 'valid_power_of_attorney_missing,contract_start_date_missing' })).toContain('fullmakt för avtalet och anläggningen. Avtalets startdatum saknas.')
  expect(switchGateText({ details: 'okand_kod' })).not.toMatch(TECHNICAL_WORDS)
  expect(registeredBasisText(['contract_check_review'])).toMatch(/signerat.*nätägaren.*behörighet/)
  for (const text of Object.values(BILATERAL_AGREEMENT_TEXT)) expect(text).not.toMatch(/Z\d\d|\bH\b/)
})
it('superadmins detalj har kod, id och felkod kvar, hopfälld', () => {
  const html = renderToStaticMarkup(createElement(SwitchTechnicalDetail, { request: { id: 'arende-1', status: 'failed', request_type: 'switch', failure_reason: 'route_missing' } as never, outbound: null,
    messages: [{ id: 'm-1', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', status: 'failed' }] as never, events: [] }))
  for (const text of ['arende-1', 'route_missing', 'PRODAT · Z03', 'm-1']) expect(html).toContain(text)
  expect(html).not.toContain('<details open')
})
