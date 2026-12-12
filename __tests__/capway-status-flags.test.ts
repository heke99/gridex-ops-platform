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
