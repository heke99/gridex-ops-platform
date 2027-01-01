import { expect, it, vi } from 'vitest'
import { contractFormAdvice, rowAdvice } from '@/lib/admin/formAdvice'
import { mapUnknownErrorToIntakeState } from '@/app/admin/customers/actions.part-2'
vi.mock('server-only', () => ({}))

it.each([
  { code: '23505', message: 'duplicate key in customer_sites' },
  Error('PGRST202: private_detail'),
  Error('unknown provider response'),
  null,
])('visar aldrig ett främmande fel i kundformuläret', error => {
  const result = mapUnknownErrorToIntakeState(error)
  expect(result.message).toMatch(/Kontrollera först kundlistan/)
  expect(result.status).toBe('error')
})
it('pekar ut landet vid saknat land', () => {
  const result = mapUnknownErrorToIntakeState({code:'23502',message:'country',details:'customer_sites'})
  expect(result.fieldErrors.country).toContain('Ange land')
})
it.each([
  ['Avtalet saknar en komplett och låst prisversion.', 'Kontrollera prislistan'],
  ['Avtalet är inte publiceringsklart. Komplettera juridik, pris eller bolagsuppgifter enligt readiness-statusen.', 'Kontrollera pris'],
  ['Avtalet kunde inte behandlas eftersom databasen inte är synkroniserad med den här versionen.', 'Kontakta'],
  ['Fel i public.data PRIVATE_CODE', 'Öppna avtalet'],
])('ger handläggaren råd om avtalet', (message, action) => {
  const advice = contractFormAdvice(message + ' Referens: ABCDEF123456.')
  expect(advice).toContain(action)
  expect(advice).not.toMatch(/PRIVATE|public\.|ABCDEF|readiness|databas/)
})
it('skiljer på fel på mätvärdet och okända fel på raden', () => {
  expect(rowAdvice(Error('value_kwh saknas eller är ogiltigt'))).toContain('Ange')
  expect(rowAdvice(Error('22001 private_detail'))).toMatch(/^Kontrollera/)
  expect(rowAdvice(null)).toMatch(/^Kontrollera/)
})
