import {
  addCalendarDays,
  currentStockholmCalendarDate,
  stockholmLocalToUtc,
  strictIsoDate,
} from '@/lib/time/stockholm'

function midnight(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: date }).toISOString()
}

function range(from: string, to: string) {
  if (from > to) throw new RangeError('Felaktigt intervall')
  return { from, to, start: midnight(from), end: midnight(addCalendarDays(to, 1)) }
}

export function activityPeriods(params: URLSearchParams) {
  function one(key: string) {
    const values = params.getAll(key)
    if (values.length > 1) throw new RangeError('Upprepat val')
    return values[0]
  }
  const period = one('period') || 'month'
  const date = strictIsoDate(one('date') || currentStockholmCalendarDate())
  let from = date
  let to = date
  let before: string
  switch (period) {
    case 'day':
      before = addCalendarDays(date, -1)
      break
    case 'week':
      from = addCalendarDays(date, -((new Date(date).getUTCDay() + 6) % 7))
      to = addCalendarDays(from, 6)
      before = addCalendarDays(from, -7)
      break
    case 'month':
      from = date.slice(0, 7) + '-01'
      to = addCalendarDays(addCalendarDays(from, 31).slice(0, 7) + '-01', -1)
      before = addCalendarDays(from, -1).slice(0, 7) + '-01'
      break
    case 'year':
      from = date.slice(0, 4) + '-01-01'
      to = date.slice(0, 4) + '-12-31'
      before = addCalendarDays(from, -1).slice(0, 4) + '-01-01'
      break
    case 'custom':
      from = strictIsoDate(one('from'))
      to = strictIsoDate(one('to'))
      before = addCalendarDays(from, -1 - (Date.parse(to) - Date.parse(from)) / 86400000)
      break
    default:
      throw new RangeError('Ogiltig period')
  }
  return { date, period, current: range(from, to), previous: range(before, addCalendarDays(from, -1)) }
}
