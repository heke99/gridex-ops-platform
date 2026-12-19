import { addCalendarDays, stockholmLocalToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { addBusinessDays, shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { edifactInstantInDeclaredOffset } from '@/lib/ediel/utilts/timezone'

export type MeteringScope = {
  // Required for M16 and M17, which are per supplier, area and BRP.
  area?: string, brp?: string
  company: string, principal: string, counterpart: string, object: string, series: string,
  environment: 'test' | 'production', role: 'DDQ' | 'DGI'
}
type Calendar = { calendar: 'K05' | null }
export type MeteringEvent =
  | { rule: 'M01' | 'M02', day: string, kind: 'production' | 'daily_withdrawal_quarter' }
  | ({ rule: 'M03', day: string, kind: 'monthly_withdrawal', reading: 'actual' | 'missing' | 'off_cycle' | 'disconnected' } & Calendar)
  | ({ rule: 'M04', day: string, availableOn: string } & Calendar)
  | { rule: 'M05' | 'M06', day: string, dailyQuarter: boolean, visit: boolean | null, fuse: number | null }
  | { rule: 'M07', day: string, monthly: boolean, nextAt: string | null }
  | { rule: 'M08', day: string, detectedOn: string }
  | { rule: 'M09', day: string, monthlyWithdrawal: boolean }
  | ({ rule: 'M10', day: string, monthlyWithdrawal: boolean } & Calendar)
  | { rule: 'M11' | 'M12', month: string, category: 'consumption' | 'loss' }
  | { rule: 'M13', month: string, correctedAt: string, preliminaryAt: string, target: string }
  | { rule: 'M14', day: string, agreement: boolean }
  | { rule: 'M15', reportedAt: string, svkAt: string }
  | { rule: 'M16' | 'M17', month: string, area: string, supplier: string, brp: string,
      basis: 'previous_year' | 'better_basis_verified' | 'measured' }

type Evidence = { scope: MeteringScope, source: string, applicable: boolean, event: MeteringEvent }
type Watch = {
  rule: MeteringEvent['rule'], status: 'watch' | 'immediate' | 'investigate' | 'advisory' | 'coincident' | 'contract_review',
  nominalDate?: string, date: string | null, at: string | null, before?: string, target?: string, reference?: string | null,
  canSend: false, grantAccess: false, externalCode: null
}
const keys = ['company', 'principal', 'counterpart', 'object', 'series', 'environment', 'role'] as const
const present = (v: unknown) => typeof v === 'string' && v.trim().length > 0
const normalTime = { raw: '+0100', offsetMinutes: 60, format: '406' } as const

// K06 is fixed UTC+1 even on a day when reporting follows summer time.
export function meteringDay(day: string) {
  const start = strictIsoDate(day)
  const boundary = (date: string) => new Date(date + 'T00:00:00+01:00').toISOString()
  return { start: boundary(start), end: boundary(addCalendarDays(start, 1)) }
}
export function lastCompletedMeteringDay(now: Date) {
  const wall = edifactInstantInDeclaredOffset(now.toISOString(), normalTime)
  if (!wall) throw new RangeError('Ogiltig mättid')
  return addCalendarDays(wall.slice(0, 10), -1)
}

function micros(at: string) {
  if (!present(at)) throw new RangeError('Tidpunkt saknas')
  const ms = instant(at).epochMs
  const digits = at.match(/\.(\d{1,6})/)?.[1] ?? ''
  return BigInt(ms) * BigInt(1000) + BigInt(digits.padEnd(6, '0').slice(3))
}
const validDay = (day: string) => strictIsoDate(day) === day
const monthStart = (month: string) => strictIsoDate(month + '-01')
const shiftMonth = (month: string, delta: number) => strictIsoDate(addMonthsIso(monthStart(month), delta)).slice(0, 7)

// Internal observation of a separately verified product, role and recipient
// branch. Neither another party's duty nor a receipt authorizes a transmission.
export function reviewMetering(scope: MeteringScope, proof: Evidence): Watch {
  const e = proof.event
  const held: Watch = { rule: e.rule, status: 'investigate', date: null, at: null,
    canSend: false, grantAccess: false, externalCode: null }
  const dated = (date: string, status: Watch['status'] = 'watch'): Watch =>
    ({ ...held, date: strictIsoDate(date), status })
  if (!present(proof.source) || proof.applicable !== true || !['DDQ', 'DGI'].includes(scope.role)
    || !['production', 'test'].includes(scope.environment)
    || !keys.every(key => present(scope[key]) && scope[key] === proof.scope?.[key])) return held
  try {
    if ('day' in e && (!validDay(e.day) || e.day < '2025-06-01')) return held
    if ('month' in e && (monthStart(e.month) !== e.month + '-01' || e.month < '2025-06')) return held
    switch (e.rule) {
      case 'M01':
      case 'M02': {
        if (e.kind !== (e.rule === 'M01' ? 'production' : 'daily_withdrawal_quarter')) return held
        const date = addCalendarDays(e.day, 1)
        const [year, month, day] = date.split('-').map(Number)
        return { ...dated(date), at: stockholmLocalToUtc({ year, month, day, hour: 9 }).toISOString() }
      }
      case 'M03': {
        if (e.calendar !== 'K05' || e.kind !== 'monthly_withdrawal' || scope.role !== 'DDQ') return held
        const last = addCalendarDays(addMonthsIso(e.day.slice(0, 7) + '-01', 1), -1)
        return dated(addBusinessDays(last, 5), e.reading === 'actual' ? 'watch' : 'investigate')
      }
      case 'M04':
        return e.calendar === 'K05' && validDay(e.availableOn) && e.availableOn >= e.day
          ? dated(addBusinessDays(e.availableOn, 1)) : held
      case 'M05':
      case 'M06': {
        if (e.dailyQuarter !== true || typeof e.visit !== 'boolean'
          || (e.visit && (typeof e.fuse !== 'number' || !Number.isFinite(e.fuse) || e.fuse <= 0))) return held
        const extended = e.visit && e.fuse !== null && e.fuse <= 63
        // EIFS 2025:1 7 kap. 5 §, F-043. Shift only the final day of these two periods.
        const nominalDate = addCalendarDays(e.day, extended ? 30 : 12)
        const rule = extended ? 'M06' : 'M05'
        try {
          return { ...dated(shiftToBusinessDay(nominalDate)), rule, nominalDate }
        } catch {
          // Keep the nominal date for review when the calendar ends.
          return { ...held, rule, nominalDate }
        }
      }
      case 'M07':
        return e.monthly === true && e.nextAt && micros(e.nextAt) >= micros(meteringDay(e.day).end)
          ? { ...held, status: 'watch', at: e.nextAt } : held
      case 'M08':
        return validDay(e.detectedOn) && e.detectedOn >= e.day ? dated(addCalendarDays(e.detectedOn, 14), 'advisory') : held
      case 'M09':
        return scope.role === 'DDQ' && e.monthlyWithdrawal === true ? dated(addCalendarDays(e.day, -3)) : held
      case 'M10':
        return scope.role === 'DDQ' && e.monthlyWithdrawal === true && e.calendar === 'K05' ? dated(addBusinessDays(e.day, 4)) : held
      case 'M11':
      case 'M12':
        if (!['consumption', 'loss'].includes(e.category)) return held
        return e.rule === 'M11' ? dated(shiftMonth(e.month, -1) + '-24')
          : dated(addCalendarDays(monthStart(shiftMonth(e.month, 3)), -1))
      case 'M13':
        // EIFS 2025:1 defines preliminary shares for the coming month even before FJAN.
        if (e.target !== shiftMonth(e.month, 12) || micros(e.correctedAt) >= micros(e.preliminaryAt)
          || stockholmDatum(e.preliminaryAt).slice(0, 7) !== shiftMonth(e.target, -1)
          || stockholmDatum(e.correctedAt) < monthStart(shiftMonth(e.month, 1))) return held
        return { ...held, status: 'immediate', before: e.preliminaryAt }
      case 'M14':
        return e.day >= '2026-10-01' && e.agreement === true ? { ...held, status: 'contract_review' } : held
      case 'M15':
        return stockholmDatum(e.reportedAt) >= '2027-01-01' && micros(e.reportedAt) === micros(e.svkAt)
          ? { ...held, status: 'coincident', at: e.reportedAt } : held
      case 'M16':
      case 'M17': {
        if (e.month < '2027-01' || ![e.area, e.supplier, e.brp].every(present)
          || scope.role !== 'DDQ' || e.supplier !== scope.principal
          || e.area !== scope.area || e.area !== proof.scope.area
          || e.brp !== scope.brp || e.brp !== proof.scope.brp) return held
        const target = shiftMonth(e.month, e.rule === 'M16' ? 1 : -1)
        if (e.rule === 'M17') return e.basis === 'measured' ? { ...held, status: 'watch', target, reference: target } : held
        if (!['previous_year', 'better_basis_verified'].includes(e.basis)) return held
        return { ...held, status: 'watch', target, reference: e.basis === 'previous_year' ? shiftMonth(target, -12) : null }
      }
      default: return held
    }
  } catch {
    // Invalid anchors or a missing calendar year never fall back to weekdays.
    return held
  }
}
