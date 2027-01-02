import { PRICE_AREA_MISSING_MESSAGE, PRICE_ROW_MISSING_MESSAGE, signingRefusalMessage } from '@/lib/customer-contracts/signingRefusal'
import { OWN_FEE_LINES_DRAFT_MESSAGE } from '@/lib/customer-contracts/manualPricingBasis'
import { expect, it } from 'vitest'
import {
  documentAdvice, earlyStartError, endedMandateAdvice, meteringPointAdvice, periodAdvice,
  signatureAdvice, signatureEvidenceAdvice, signaturePageAdvice,
} from '@/lib/admin/customerCardAdvice'
import { INCOMPLETE_DRAFT_SIGNING_MESSAGE } from '@/lib/customer-contracts/organizationSigning'
import { INVOICE_FEE_REFUSED_MESSAGE } from '@/lib/customer-contracts/invoiceFeeRule'

const sender = 'Signeringslänken kan inte skickas. Bolagets e-postinställningar saknar '
const privateDetail = 'PGRST202 public.customer_contracts PRIVATE_DETAIL'

it.each([
  earlyStartError, signatureEvidenceAdvice, INCOMPLETE_DRAFT_SIGNING_MESSAGE, INVOICE_FEE_REFUSED_MESSAGE,
  'Bolagets ägare eller en bolagsansvarig behöver först färdigställa avtalets priser och villkor.',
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

it.each([
  ['Kundavtalet hittades inte.', 'Öppna kundkortet'],
  ['Avtalet är redan signerat.', 'Kontrollera signeringstiden'],
  ['Avtalet tillhör inte kunden eller bolaget.', 'välj rätt avtal'],
  ['Kunden hittades inte.', 'Öppna kundlistan'],
  ['Kunden hanteras av behörig handläggare.', 'Lämna över'],
  [sender + 'en verifierad domän.', 'Be bolagets administratör'],
])('visar nästa steg för ett känt besked utan att ändra omdirigeringen', (message, action) => {
  expect(signatureAdvice(Error(message))).toBe(message)
  expect(signaturePageAdvice(message)).toContain(action)
  expect(signaturePageAdvice(message + privateDetail)).not.toContain(privateDetail)
})

it('hjälper kunden till rätt anläggning när dokumentets mätpunkt är oklar', () => {
  expect(documentAdvice(Error('Avtalets mätpunkt kunde inte bekräftas för anläggningen.')))
    .toContain('Kontrollera anläggningen och mätpunkten')
})

it.each([
  'Elområde saknas. Välj en anläggning eller mätpunkt som har elområde SE1–SE4. Ett fast pris gäller i kundens elområde.',
  'Ett avtal med handskrivet pris kan inte skickas för underskrift med egna tillägg. Ta bort tilläggen eller välj ett avtal från prislistan där de ingår.',
  signingRefusalMessage({ message: 'one_off_publication_refused', details: 'price_areas_missing' })!,
  signingRefusalMessage({ message: 'one_off_publication_refused', hint: JSON.stringify([
    { code: 'discount_months_missing' }, { code: 'price_areas_missing' }, { code: 'vat_rate_invalid' }, { code: privateDetail },
  ]) })!,
  signingRefusalMessage({ message: 'contract_price_area_source_conflict' })!,
  // Version 2: ett avtal som inte går att rätta får rådet att skapa ett nytt.
  signingRefusalMessage({ message: 'one_off_publication_refused', hint: JSON.stringify([{ code: 'discount_months_missing' }, { code: 'price_areas_missing' }]) }, false)!,
  signingRefusalMessage({ message: 'Ogiltig prismodell.' }, false)!,
  PRICE_AREA_MISSING_MESSAGE, PRICE_ROW_MISSING_MESSAGE, OWN_FEE_LINES_DRAFT_MESSAGE,
  'Avtalets villkor kunde inte göras klara. Ladda om sidan och försök igen.',
  signingRefusalMessage({ message: 'legal_requirement_rule_missing:example' })!,
])('bevarar ett fullständigt prisbesked men blockerar fri text', message => {
  expect(message).not.toContain(privateDetail)
  expect(signatureAdvice(Error(message))).toBe(message)
  expect(signaturePageAdvice(message)).toBe(message)
  for (const extra of [' ' + privateDetail, ' ', '\n', ' ' + message]) {
    expect(signaturePageAdvice(message + extra)).toContain('Kontrollera befintliga länkar')
  }
})

it('visar bara det kända området och rabattens orsak vid flera hinder', () => {
  const hint = JSON.stringify([{ code: 'price_areas_missing' }, { code: 'discount_months_missing' }])
  const text = signatureAdvice(signingRefusalMessage({ message: 'one_off_publication_refused', hint }))
  expect(text).toContain('Elområde saknas.')
  expect(text).toContain('Rabatten saknar')
  expect(signatureAdvice(text + ' ' + text.slice(text.indexOf('Elområde')))).toContain('Kontrollera befintliga länkar')
})

it('godtar inte rådet om ett nytt avtal efter ett besked som inte kan få det', () => {
  const repairable = signingRefusalMessage({ message: 'one_off_publication_refused', details: 'price_areas_missing' })!
  for (const text of [repairable, 'Signeringslänken fungerar inte.', privateDetail]) {
    expect(signatureAdvice(text + ' Det går inte att rätta i det här avtalet. Skapa ett nytt avtal.')).toContain('Kontrollera befintliga länkar')
  }
})
