import { expect, it } from 'vitest'
import {
  documentAdvice, earlyStartError, endedMandateAdvice, meteringPointAdvice, periodAdvice,
  requestPreviewAdvice, signatureAdvice, signatureEvidenceAdvice,
} from '@/lib/admin/customerCardAdvice'
import { INCOMPLETE_DRAFT_SIGNING_MESSAGE } from '@/lib/customer-contracts/organizationSigning'
import { INVOICE_FEE_REFUSED_MESSAGE } from '@/lib/customer-contracts/invoiceFeeRule'

const sender = 'Signeringslänken kan inte skickas. Bolagets e-postinställningar saknar '
const privateDetail = 'PGRST202 public.customer_contracts PRIVATE_DETAIL'

it.each([
  earlyStartError, signatureEvidenceAdvice, INCOMPLETE_DRAFT_SIGNING_MESSAGE, INVOICE_FEE_REFUSED_MESSAGE,
  'En avtalsansvarig behöver först färdigställa avtalets priser och villkor.',
  'Kunden hanteras av behörig handläggare.',
  'Ditt medlemskap i bolaget behöver vara aktivt för att begära underskrift.',
  'Använd den e-postadress som är sparad på kundkortet.',
  sender + 'en verifierad domän, en aktiv mall för avtalsbekräftelse.',
])('behåller känt råd vid både omdirigering och sidvisning', message => {
  const query = signatureAdvice(Error(message))
  expect(query).toBe(message)
  expect(signatureAdvice(query)).toBe(message)
})

it.each([
  Error(privateDetail), privateDetail, { message: privateDetail }, [privateDetail],
  earlyStartError + privateDetail, sender + 'en verifierad domän, ' + privateDetail + '.',
  sender + 'en verifierad domän, en verifierad domän.', null,
])('uppmanar till kontroll före omtag vid okänt utfall', value => {
  const message = signatureAdvice(value)
  expect(message).toContain('Kontrollera befintliga länkar och utskick')
  expect(message).not.toContain(privateDetail)
  expect(signatureAdvice(message)).toBe(message)
})

it('bevarar behörighetsbesked utan teknisk kod', () => {
  for (const value of ['Forbidden', 'Unauthorized']) {
    const message = signatureAdvice(Error(value))
    expect(message).toContain('behörighet')
    expect(signatureAdvice(message)).toBe(message)
    expect(documentAdvice(Error(value))).toBe(message)
  }
})

it('skiljer på tillhörighet, period och okända dokumentfel', () => {
  const advice = 'Välj ett signerat avtal för den här kunden och anläggningen.'
  expect(documentAdvice(Error(advice))).toBe(advice)
  expect(documentAdvice(Error(advice + privateDetail))).not.toContain(privateDetail)
  expect(periodAdvice(Error('Periodens första dag måste anges som YYYY-MM-DD.'))).toContain('startdatum')
  expect(periodAdvice(Error('Periodens sista dag är inte ett giltigt kalenderdatum.'))).toContain('slutdatum')
  expect(periodAdvice(Error(privateDetail))).not.toContain(privateDetail)
  expect(endedMandateAdvice('revoked')).toContain('återkallad')
  expect(endedMandateAdvice('replaced')).toContain('ersatt')
  expect(endedMandateAdvice('expired')).toContain('utgången')
})

it('visar varje relevant råd en gång utan fältnamn eller valideringsfel', () => {
  const issues = ['meter_point_id', 'reading_frequency', 'reading_frequency', privateDetail].map(key => ({
    path: [key, 'child'], message: privateDetail,
  }))
  const message = meteringPointAdvice(issues)
  expect(message).toContain('Ange mätpunktens nummer')
  expect(message.match(/läses av/g)).toHaveLength(1)
  expect(message).toContain('Öppna kundkortet')
  expect(message).not.toMatch(/_|child|PGRST/)
})

it('visar vad provkörningen skulle göra och lämnar varningar till loggen', () => {
  const warnings = [{ code: 'route_profile_disabled', message: privateDetail }, { code: privateDetail, message: privateDetail }]
  const advice = requestPreviewAdvice({ wouldCreateOutbound: true, wouldPrepareEdielMessage: false, wouldClearBlocker: false, warnings })
  expect(advice).toContain('Ett utskick skulle skapas')
  expect(advice).toContain('Inget nytt meddelande')
  expect(advice).toContain('Ingen spärr')
  expect(advice).toContain('administratör')
  expect(advice).not.toMatch(/_|private|PGRST/i)
  expect(warnings[0].message).toBe(privateDetail)
})
