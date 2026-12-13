import { expect, it } from 'vitest'
import { normalizeCapwayInvoiceStatus } from '@/lib/integrations/billing/capway/statusMapper'

it.each([-1, 1.25, -0.5, 2_147_483_649, '', '   ', '2147483649'])('returns unknown for invalid status flags %j', flags => {
  expect(normalizeCapwayInvoiceStatus(flags)).toBe('unknown')
})

it.each([
  [0, 'registered'], [1, 'paid'], [' 2 ', 'unpaid'], [4 | 8, 'overdue'],
  [8, 'reminder_sent'], [16, 'collection'], [64, 'credited'], [null, 'unknown'],
] as const)('preserves existing status handling for valid flags %j', (flags, expected) => {
  expect(normalizeCapwayInvoiceStatus(flags)).toBe(expected)
})

it.each(['0x1', '1.00000000000000001', '1,00000000000000001', '1e0', '0b1', '-1e-999'])(
  'rejects malformed int32 status text before numeric conversion %j', status => {
    expect(normalizeCapwayInvoiceStatus(status)).toBe('unknown')
  },
)

it.each([
  ['0001', 'paid'], [' 0000 ', 'registered'], ['2147483647', 'paid'], ['2147483648', 'unknown'],
] as const)('checks the decimal int32 boundary and leading zeros for %j', (status, expected) => {
  expect(normalizeCapwayInvoiceStatus(status)).toBe(expected)
})
