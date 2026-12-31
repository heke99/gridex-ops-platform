import { describe, expect, it } from 'vitest'
import { FIRST_E73_HOLD, firstE73Held } from '@/lib/ediel/production/firstE73Hold'

const question = {
  environment: 'production', direction: 'outbound', message_family: 'UTILTS', message_code: 'E73',
  original_message_code: 'E73', related_message_id: 'E73', raw_payload: "RFF+ACW:E73'",
}
describe('första egna E73 i produktion', () => {
  it.each(['queued','sending','retry','confirmed_missing'])('håller varje nytt försök, även %s', status => {
    const row = { ...question, status }
    expect(FIRST_E73_HOLD).toBe('first_e73_owner_consent_required')
    expect(firstE73Held(row)).toBe(true)
    expect(firstE73Held(row)).toBe(true)
  })
  it('skiljer på riktning, miljö och egen meddelandetyp', () => {
    expect(firstE73Held({ ...question, message_family: ' utilts ', message_code: ' e73 ' })).toBe(true)
    expect(firstE73Held({ ...question, direction: 'inbound' })).toBe(false)
    expect(firstE73Held({ ...question, environment: 'test' })).toBe(false)
  })
  it.each([
    ['APERAK','E73'], ['CONTRL','E73'], ['UTILTS_ERR','E73'], ['UTILTS','ERR'],
    ['UTILTS','E66'], ['UTILTS','S02'], ['UTILTS','S03'], ['UTILTS','E31'],
    ['PRODAT','Z03'], ['PRODAT','Z04'], ['PRODAT','Z13'],
  ])('lämnar %s %s med E73-referens till de vanliga kontrollerna', (message_family,message_code) => {
    expect(firstE73Held({ ...question, message_family, message_code })).toBe(false)
  })
})
