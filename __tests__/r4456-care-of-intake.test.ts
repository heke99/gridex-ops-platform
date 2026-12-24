// r4456: NY.41
import { expect, it } from 'vitest'
import { registeredCareOf } from '@/lib/ediel/prodat/addressSlots'
import { heldBasisText } from '@/lib/ediel/production/registeredBasisText'

it.each(['Test Person', 'c/o Test Person', 'C/OTest Person'])('en enda markering för %s', value => {
  expect(registeredCareOf(value)).toBe('c/o Test Person')
})
it('saknad uppgift är tom', () => expect(registeredCareOf(null)).toBeNull())
it.each(['Lgh 1101','c/o Lgh 1101','Lägenhet 12','c/o','A'.repeat(32)])('stoppar %s', value => {
  expect(() => registeredCareOf(value)).toThrow()
})
it.each(['registered_address_parts_invalid','registered_address_parts_ambiguous'])('förklarar rättning för %s', code => {
  expect(heldBasisText('customer_masterdata_held:' + code)).toMatch(/c\/o.*förbered/i)
})
it.each(['prepared','current'])('ändrat underlag kräver ny förberedelse %s', phase => {
  expect(heldBasisText('customer_masterdata_' + phase + '_source_changed')).toMatch(/förbered/i)
})
