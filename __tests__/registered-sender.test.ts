import { expect, it } from 'vitest'
import { registeredSenderMatches as matches } from '@/lib/ediel/core/registeredSenderSubaddress'
const route = { sender_subaddress: 'EL', sender_sub_address: 'EL', own_subaddress: 'EL' }
it.each(['sender_subaddress','sender_sub_address','sender_subaddress_prodat'] as const)('compares actor field %s with every active route alias', key => {
  const selected = { [key]: 'EL' }
  expect(matches('PRODAT', selected, route)).toBe(true)
  expect(matches('PRODAT', selected, {})).toBe(false)
  expect(matches('PRODAT', {}, route)).toBe(false)
  expect(matches('PRODAT', {}, {})).toBe(true)
  for(const alias of ['sender_subaddress','sender_sub_address','own_subaddress']) {
    expect(matches('PRODAT', selected, { ...route, [alias]: 'OTHER' })).toBe(false)
    expect(matches('PRODAT', {}, { [alias]: 'OTHER' })).toBe(false)
  }
})
it('uses the specific address before the common fallback and never uses a PRODAT address on UTILTS', () => {
  expect(matches('PRODAT', { sender_subaddress_prodat: 'EL', sender_subaddress: 'GEN' }, route)).toBe(true)
  expect(matches('PRODAT', { sender_subaddress_prodat: '  ', sender_subaddress: 'EL' }, route)).toBe(true)
  expect(matches('PRODAT', { sender_subaddress: 'EL', sender_sub_address: 'OTHER' }, route)).toBe(false)
  expect(matches('UTILTS', { sender_subaddress_prodat: 'EL' }, {})).toBe(true)
  expect(matches('UTILTS', { sender_subaddress_utilts: 'EL' }, route)).toBe(false)
  expect(matches('UTILTS', { sender_sub_address: 'EL' }, {})).toBe(false)
})
