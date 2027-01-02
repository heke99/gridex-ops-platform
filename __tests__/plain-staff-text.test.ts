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
import { PLAIN_FALLBACK, PLAIN_NEUTRAL, plainStaffText, TECHNICAL_WORDS } from '@/lib/ui/plainStaffText'

it.each([
  ['APERAK APERAK saknas.', 'Kvittens saknas.'],
  ['Ett APERAK APERAK saknas.', 'Ett svar saknas.'],
  ['Svaret på APERAK APERAK ska vara sänt senast 2027-01-01 11:30 svensk tid.', 'Svaret ska skickas senast 2027-01-01 11:30 svensk tid.'],
  ['Svaret på APERAK APERAK saknas.', 'Svaret på kvittensen saknas.'],
  ['Kontrollera UTILTS-meddelandet', 'Kontrollera meddelandet med mätvärden'],
  ['Kontrollera kundens adress.', 'Kontrollera kundens adress.'],
  ['PRODAT Z03 stoppades: bolagets driftläge kunde inte läsas. Inget Z03 har skapats.', 'Anmälan stoppades: bolagets driftläge kunde inte läsas. Ingen anmälan har skapats.'],
  ['PRODAT Z09 APERAK payload snapshot', PLAIN_NEUTRAL],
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

// Verkliga texter ur koden och databasen. Provet gäller betydelsen, inte bara att koden är borta.
it.each([
  ['Switchärende skapat och köat för vidare handläggning.', 'Ärendet är skapat och väntar på handläggning.'],
  ['Switchärende skapat men väntar på komplettering: Kundens fullmakt saknas.', 'Ärendet är skapat men behöver kompletteras: Kundens fullmakt saknas.'],
  ['Switchärende uppdaterat till status completed.', 'Ärendet är uppdaterat. Ny status: Klar.'],
  ['Switchen slutfördes manuellt från operations.', 'Bytet är slutfört.'],
  ['Switchen slutfördes från bulk-kön för ready-to-execute.', 'Bytet är slutfört.'],
  ['Leveransen aktiverades automatiskt efter inbound PRODAT Z04 och uppnått startdatum.', 'Leveransen startade automatiskt på startdagen, efter nätägarens svar.'],
  ['Ta hand om anvisningen av leverantör (Z04A)', 'Ta hand om anvisningen av leverantör'],
  ['Kontrollera Z04D', 'Kontrollera nätägarens anmälan om mottagning av el'],
  ['Invänta svar på Z03C.', 'Invänta svar på återtaget av anmälan till nätägaren.'],
  ['Z04A väntar på svar.', 'Nätägarens anmälan om anvisad leverans eller sistahandsleverans väntar på svar.'],
  ['Kontrollera Z04C.', 'Kontrollera nätägarens återtag av sitt tidigare besked.'],
  ['Kontrollera Z05C.', 'Kontrollera återtaget av beskedet om att leveransen upphör.'],
  ['Z01 är förberedd och väntar på svar.', 'Frågan till nätägaren om nätavtalet är förberedd och väntar på svar.'],
  ['Nätägarens Z02 saknas.', 'Nätägarens svar om nätavtalet saknas.'],
  ['Inget Z06 har kommit.', 'Inget meddelande har kommit.'],
  ['Ärendet hör till en annan tenant.', 'Ärendet hör till ett annat bolag.'],
  ['Z04-fristen går ut i dag. Z04 saknas.', 'Fristen för nätägarens svar går ut i dag. Nätägarens svar saknas.'],
  ['Skicka Z03 till switch@bolag.example och bifoga Z04_svar.pdf.', 'Skicka anmälan till nätägaren till switch@bolag.example och bifoga Z04_svar.pdf.'],
])('betydelsen finns kvar: %s', (saved, shown) => { expect(plainStaffText(saved)).toBe(shown) })
it('bara meningen som inte går att skriva om byts, och en lyckad händelse visas aldrig som att något saknas', () => {
  expect(plainStaffText('Kontrollera adressen. Payload hash saknas i RPC. Ring kunden.')).toBe(`Kontrollera adressen. ${PLAIN_FALLBACK} Ring kunden.`)
  expect(plainStaffText('1. Ring kunden.\n2. Kör RPC mot backend.\n3. Stäng uppgiften.')).toBe(`1. Ring kunden.\n2. ${PLAIN_NEUTRAL}\n3. Stäng uppgiften.`)
  expect(plainStaffText('Payload snapshot sparad.')).toBe(PLAIN_NEUTRAL)
  expect(plainStaffText('RPC snapshot blockerades: Kundens adress saknas.')).toBe('Kundens adress saknas.')
})
