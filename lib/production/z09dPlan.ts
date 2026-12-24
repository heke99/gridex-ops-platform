import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import type { ProductionContractBasis } from '@/lib/ediel/production/contractSource'
import { assertZ09Object } from '@/lib/ediel/prodat/z09Object'
import { checkProductionScope, type ProductionScope } from './noticePlan'

export type Z09DFields = { '262': string } & (
  | { '210': string; '211'?: never }
  | { '211': string; '210'?: never }
)

// Boundary day is the day printed on the notice, including when reversing
// a previous notice. Only the end of an agreement needs a calendar increment.
export function z09dFields(side:'start'|'end', boundaryDay:string, productionBrp:string): Z09DFields {
  if (typeof productionBrp !== 'string' || !/^\d{5}$/.test(productionBrp)) throw new Error('production_brp_required')
  const stamp = strictIsoDate(boundaryDay).replaceAll('-','')+'0000'
  if (side === 'start') return { '210':stamp, '262':productionBrp }
  if (side === 'end') return { '211':stamp, '262':productionBrp }
  throw new Error('production_contract_boundary_required')
}

type Origin = 'Z03L' | 'Z03LK' | 'Z09D'
type Basis = Pick<ProductionContractBasis, 'status'|'companyId'|'customerId'|'pointId'|'gridArea'|'contractId'
  |'brpEdielId'|'eventKind'|'eventId'|'sourceReference'|'boundaryAt'>
export type AgreementNotice = { basis: Basis } & (
  | { kind:'start'; date:string; origin:Origin|'obligation'|'resumed_obligation' }
  | { kind:'end'; lastDay:string; origin:Origin; receivedZ05L:boolean; suppliesConsumption:boolean }
)
export type Z09DPlan =
  | { status:'wait'; until:string }
  | { status:'review'; reason:'late' }
  | { status:'omit'; reason:'z05l'|'already_notified' }
  | { status:'proposed'; fields:Z09DFields; eventId:string; reference:string; pointId:string; gridArea:string
      deadline:string; afterEnd?:'obligation'|'await_z05l' }

// The history applies to this contract. A new agreement after an intervening
// obligation has a new source event. No draft or reservation is made here.
export function planZ09D(scope:ProductionScope & { contractId:string }, event:AgreementNotice, today:string): Z09DPlan {
  const b = event.basis
  assertZ09Object(b)
  checkProductionScope(scope,{ ...b, productionId:b.pointId })
  if (b.status !== 'authorized' || !b.eventId?.trim() || !b.sourceReference?.trim() ||
      !scope.contractId?.trim() || scope.contractId !== b.contractId ||
      (event.kind !== 'start' && event.kind !== 'end') ||
      b.eventKind !== (event.kind === 'start' ? 'signed' : 'ceased')) throw new Error('production_contract_event_mismatch')
  const deadline = strictIsoDate(event.kind === 'start' ? event.date : event.lastDay)
  const day = event.kind === 'start' ? deadline : addCalendarDays(deadline,1)
  strictIsoDate(b.boundaryAt.slice(0,10))
  if (Date.parse(b.boundaryAt) !== Date.parse(day+'T00:00:00+01:00') || !/(Z|[+-]\d\d:\d\d)$/.test(b.boundaryAt)
     || /\.\d*[1-9]/.test(b.boundaryAt)) throw new Error('production_contract_boundary_mismatch')
  const now = strictIsoDate(today)
  const notified = ['Z03L','Z03LK','Z09D'].includes(event.origin)
  if (event.kind === 'start') {
    if (notified) return {status:'omit',reason:'already_notified'}
    if (!['obligation','resumed_obligation'].includes(event.origin)) throw new Error('production_notice_history_required')
  } else {
    if (!notified || typeof event.receivedZ05L !== 'boolean' || typeof event.suppliesConsumption !== 'boolean') {
      throw new Error('production_notice_history_required')
    }
    if (event.receivedZ05L) return {status:'omit',reason:'z05l'}
    const until = addCalendarDays(deadline,-10)
    if (now < until) return {status:'wait',until}
  }
  if (now > deadline) return {status:'review',reason:'late'}
  const proposal = {status:'proposed' as const, fields:z09dFields(event.kind,day,b.brpEdielId),
    eventId:b.eventId,reference:b.sourceReference,pointId:b.pointId,gridArea:b.gridArea,deadline}
  return event.kind === 'start' ? proposal : {...proposal,afterEnd:event.suppliesConsumption ? 'obligation' : 'await_z05l'}
}
