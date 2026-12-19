// finding: FK-04 (C2)
import { describe, expect, it } from 'vitest'
import { capwayInvoiceDates, swedishCalendarDayAtNoonUtc } from '@/lib/billing/capwayInvoiceDates'
import { requiredInvoiceDueDate } from '@/lib/billing/invoicePaymentPeriod'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

describe('FK-04 svensk kalenderdag för fakturadatum och förfallodag till Capway', () => {
  it.each([
    ['vintertid 00:30', '2026-01-14T23:30:00.000Z', '2026-01-15'],
    ['sommartid 00:30', '2026-06-08T22:30:00.000Z', '2026-06-09'],
    ['sommartid 01:59', '2026-07-31T23:59:00.000Z', '2026-08-01'],
    ['mitt på dagen', '2026-03-10T10:00:00.000Z', '2026-03-10'],
  ])('%s: fakturadatum är utskicksdagen i svensk tid och förfallodagen den registrerade dagen', (_label, instant, sendDate) => {
    expect(stockholmDateForInstant(instant)).toBe(sendDate)
    const dueDay = requiredInvoiceDueDate({ sendDate, paymentDays: 20, consumer: true })
    const dates = capwayInvoiceDates({ sendInstant: instant, sendDate, dueDay })
    expect(dates.invoiceDate.slice(0, 10)).toBe(sendDate)
    expect(stockholmDateForInstant(dates.invoiceDate)).toBe(sendDate)
    expect(dates.dueDate.slice(0, 10)).toBe(dueDay)
    expect(stockholmDateForInstant(dates.dueDate)).toBe(dueDay)
    expect(Number(dueDay.slice(8, 10))).toBeGreaterThanOrEqual(28)
    expect(Date.parse(dates.dueDate) - Date.parse(dates.invoiceDate)).toBe(dates.paymentDays * 86_400_000)
  })

  it('formatet är det som reserveringen i databasen kräver', () => {
    const dates = capwayInvoiceDates({ sendInstant: '2026-01-02T23:30:00.000Z', sendDate: '2026-01-03', dueDay: '2026-01-28' })
    for (const value of [dates.invoiceDate, dates.dueDate]) expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(dates).toEqual({ invoiceDate: '2026-01-03T12:00:00.000Z', dueDate: '2026-01-28T12:00:00.000Z', paymentDays: 25 })
  })

  it('nekar en utskicksdag som inte är svensk tid för utskicket och en förfallodag som inte ligger efter fakturadatum', () => {
    expect(() => capwayInvoiceDates({ sendInstant: '2026-01-14T23:30:00.000Z', sendDate: '2026-01-14', dueDay: '2026-02-04' }))
      .toThrow(/svensk tid/)
    expect(() => capwayInvoiceDates({ sendInstant: '2026-01-14T23:30:00.000Z', sendDate: '2026-01-15', dueDay: '2026-01-15' }))
      .toThrow(/efter fakturadatum/)
    expect(() => swedishCalendarDayAtNoonUtc('2026-13-01')).toThrow()
  })
})
