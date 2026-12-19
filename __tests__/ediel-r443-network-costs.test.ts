import { expect, it } from 'vitest'
import { supplierActivityCounts } from '../lib/ediel/rulebook/networkCosts'

it('NK09 G22 returns only approved statistics for the selected supplier', () => {
  const a = { company: 'A', event: '1', kind: 'signed' as const, price: 50, authorized: true }
  const input = [a, a, { ...a, event: '2', kind: 'sent' as const }, { ...a, event: '3', company: 'B' }, { ...a, event: '4', authorized: false }]
  expect(supplierActivityCounts('A', input)).toEqual({ sent: 1, signed: 1, requested: 0, permitted: 0, series: 0 })
})
