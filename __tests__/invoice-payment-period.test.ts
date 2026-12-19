import { expect, it } from 'vitest'
import { paymentPeriodDays, paymentPeriodTooShortMessage, requiredInvoiceDueDate, verifiedRecordedDueDate } from '@/lib/billing/invoicePaymentPeriod'

const terms = { sendDate: '2028-02-09', paymentDays: 20, consumer: true }
it.each(['2027-02-29', '2027-04-31', '2027-00-01', '2027-12-00', ' 2027-02-01', '2027-01-01T10:00:00Z'])('A11 rejects invalid calendar day %s', invalid => {
  expect(() => requiredInvoiceDueDate({ ...terms, sendDate: invalid })).toThrow()
  expect(() => paymentPeriodDays(invalid, terms.sendDate)).toThrow()
  expect(() => paymentPeriodDays(terms.sendDate, invalid)).toThrow()
  expect(paymentPeriodTooShortMessage({ message: 'invoice_payment_period_too_short', details: JSON.stringify({ requiredDueDate: invalid }) })).not.toContain(invalid)
})
it('A11 refuses unrepresentable terms and impossible resulting dates', () => {
  expect(() => requiredInvoiceDueDate({ ...terms, paymentDays: Number.MAX_SAFE_INTEGER })).toThrow()
  expect(() => requiredInvoiceDueDate({ ...terms, sendDate: '9999-12-20' })).toThrow()
})
it('A11 keeps calendar dates over leap day and both Swedish time changes', () => {
  expect(requiredInvoiceDueDate(terms)).toBe('2028-02-29')
  for (const [sendDate, due] of [['2026-03-10', '2026-03-30'], ['2026-10-06', '2026-10-26']]) {
    expect(requiredInvoiceDueDate({ ...terms, consumer: false, sendDate })).toBe(due)
    expect(paymentPeriodDays(sendDate, due)).toBe(20)
  }
})
it('A12 a documented deviation cannot erase the agreed term or alter the frozen send day', () => {
  const request = { ...terms, sendDate: '2027-02-01', paymentDays: 25 }
  const recorded = { sendDate: request.sendDate, rule: 'consumer_documented_deviation', dueDate: '2027-02-26' }
  expect(verifiedRecordedDueDate({ ...request, recorded })).toBe(recorded.dueDate)
  expect(requiredInvoiceDueDate(request)).toBe('2027-02-28')
  expect(() => verifiedRecordedDueDate({ ...request, sendDate: '2027-02-02', recorded })).toThrow()
  expect(() => verifiedRecordedDueDate({ ...request, paymentDays: 29, recorded })).toThrow()
})
