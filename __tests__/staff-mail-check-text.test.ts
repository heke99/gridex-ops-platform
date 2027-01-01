import { expect, it } from 'vitest'
import { deliveryResult } from '@/components/admin/ediel/EdielDeliveryReportsPanel'
import { mailCheckText } from '@/lib/inbound-mail/checkText'

it.each([
  ['delivered', 'Rapporten anger att meddelandet kom fram.'],
  ['delayed', 'Meddelandet är försenat.'],
  ['failed', 'Meddelandet kom inte fram.'],
  ['UNEXPECTED', 'Det går inte att avgöra om meddelandet kom fram.'],
])('förklarar leveransbeskedet %s', (action, text) => {
  expect(deliveryResult(action)).toBe(text)
})
it('visar varken okända fel eller interna tabellnamn', () => {
  for (const name of ['Table: hidden_name', 'UNKNOWN_CODE']) {
    const text = mailCheckText({name, status:'fail', message:'INTERNAL_ERROR'}).join(' ')
    expect(text).toContain('Kontakta supporten')
    expect(text).not.toMatch(/hidden_name|UNKNOWN_CODE|INTERNAL_ERROR/)
  }
})
