import { expect, it } from 'vitest'
import { activityPeriods } from '@/lib/analytics/activityPeriod'

it('compares civil days even across Stockholm clock changes', () => {
  const { current, previous } = activityPeriods(new URLSearchParams('period=day&date=2026-03-29'))
  expect(current).toMatchObject({ start: '2026-03-28T23:00:00.000Z', end: '2026-03-29T22:00:00.000Z' })
  expect(previous.from).toBe('2026-03-28')
})
it('uses full calendar months, Monday weeks and equal custom intervals', () => {
  const period = (q: string) => activityPeriods(new URLSearchParams(q))
  expect(period('date=2024-03-08').previous).toMatchObject({ from: '2024-02-01', to: '2024-02-29' })
  expect(period('period=week&date=2025-01-01').current.from).toBe('2024-12-30')
  expect(period('period=year&date=2024-01-15').previous.to).toBe('2023-12-31')
  expect(period('period=custom&from=2025-01-01&to=2025-01-03').previous.from).toBe('2024-12-29')
  for (const q of [
    'date=2025-02-29',
    'period=day&period=week',
    'period=custom&from=2024-01-02&to=2024-01-01',
    'period=x',
  ]) {
    expect(() => period(q)).toThrow()
  }
})
