import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'

export type ProductionScope = { companyId: string; customerId: string; productionId: string }
type Start = { kind: 'start'; productionBrp: string } & (
  | { source: 'other' | 'obligation'; withdrawal?: never }
  | { source: 'connection' | 'move'; withdrawal?: ProductionScope & { point: string; brp: string } }
)
type Withdrawal = { kind: 'withdraw' } & (
  | { code: 'Z03L' | 'Z03LK'; reference: string }
  | { code: 'Z09D'; productionBrp: string }
)
type End = { kind: 'end'; origin: 'Z03L' | 'Z03LK' | 'Z09D'; receivedZ05L: boolean; productionBrp: string }
type Event = ProductionScope & { date: string } & (Start | Withdrawal | End)
export type ProductionNotice = { point: string } & (
  | { code: 'Z03L'; date: string; brp: string; deadline: string }
  | { code: 'Z03LK'; date: string; brp: string }
  | { code: 'Z03C'; reference: string; target: string }
  | ({ code: 'Z09D'; brp: string } & ({start: string} | {reverseStart: string} | {lastDay: string}))
)

function required(value: string) {
  if (!value?.trim() || value !== value.trim()) throw new Error('production_notice_evidence_required')
  return value
}
export function checkProductionScope(scope: ProductionScope, fact: ProductionScope) {
  for (const key of ['companyId','customerId','productionId'] as const) {
    if (required(scope[key]) !== fact[key]) throw new Error('production_notice_scope_mismatch')
  }
}

// NY.63. Call with verified facts and the BRP for the relevant area and
// delivery date. A proposal conveys neither send authority nor approval.
export function planProductionNotice(scope: ProductionScope, event: Event): ProductionNotice[] {
  checkProductionScope(scope, event)
  const date = strictIsoDate(event.date)
  const point = scope.productionId
  if (event.kind === 'end') {
    if (!['Z03L','Z03LK','Z09D'].includes(event.origin) || typeof event.receivedZ05L !== 'boolean') {
      throw new Error('production_notice_history_required')
    }
    return event.receivedZ05L ? [] : [{ code:'Z09D', point, brp:required(event.productionBrp), lastDay:date }]
  }
  if (event.kind === 'withdraw') {
    if (event.code === 'Z09D') return [{ code:'Z09D', point, brp:required(event.productionBrp), reverseStart:date }]
    if (event.code === 'Z03L' || event.code === 'Z03LK') {
      return [{ code:'Z03C', point, reference:required(event.reference), target:event.code === 'Z03L' ? addCalendarDays(date,-4) : date }]
    }
  } else if (event.kind === 'start') {
    const brp = required(event.productionBrp)
    if (event.source === 'move' || event.source === 'connection') {
      const notices: ProductionNotice[] = [{ code:'Z03LK', point, brp, date }]
      const other = event.withdrawal
      if (other) {
        checkProductionScope(scope, other)
        if (other.point === point) throw new Error('production_notice_distinct_points_required')
        notices.push({ code:'Z03LK', point:required(other.point), brp:required(other.brp), date })
      }
      return notices
    }
    if (event.withdrawal) throw new Error('production_notice_conflicting_start')
    if (event.source === 'other') return [{ code:'Z03L', point, brp, date, deadline:addCalendarDays(date,-14) }]
    if (event.source === 'obligation') return [{ code:'Z09D', point, brp, start:date }]
  }
  throw new Error('production_notice_source_required')
}
