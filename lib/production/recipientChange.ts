import { strictIsoDate } from '@/lib/time/stockholm'
import { checkProductionScope, planProductionNotice, type ProductionNotice, type ProductionScope } from './noticePlan'

type SupplyPair = ProductionScope & { consumptionId: string }
type NetworkEnd = ProductionScope & { code: 'Z05L'; point: string; date: string; reference: string }
type Cancellation = Omit<NetworkEnd, 'code'> & { code: 'Z05C' }
type Agreement = ProductionScope & { start: string; lastDay: string | null }
type NewAgreement = ProductionScope & { date: string; productionBrp: string }
export type RecipientChange = {
  consumption: NetworkEnd
  production: NetworkEnd | null
  cancellation?: Cancellation
  keepProduction: boolean
  today?: string
  newContract?: NewAgreement
  // For a new agreement, null means the caller checked its start history.
  priorStart?: (ProductionScope & { code:'Z03L' | 'Z03LK' | 'Z09D'; date:string }) | null
} & (
  | { source: 'contract'; contract: Agreement }
  | { source: 'obligation' | 'other'; contract?: never }
)

type ReviewReason = 'missing_production_end' | 'conflicting_production_end' | 'new_contract_required' | 'deadline_passed'
export type RecipientChangePlan = { consumptionEnd: string; notices: ProductionNotice[] } & (
  | { production: 'end'; productionEnd: string }
  | { production: 'keep' | 'await_z05c' | 'await_z04l' | 'unchanged' }
  | { production: 'review'; reason: ReviewReason; contactGridOwner: boolean; contactCustomer?: true }
)

function checkEnd(scope: SupplyPair, end: NetworkEnd | Cancellation, code: 'Z05L' | 'Z05C', point: string) {
  checkProductionScope(scope, end)
  if (end.code !== code || end.point !== point || !end.reference?.trim() || end.reference !== end.reference.trim()
    || strictIsoDate(end.date) !== end.date) throw new Error('recipient_change_end_mismatch')
}

// PM.08, PM.09. Dates on Z05L are the first days without supply. The
// caller supplies the linked points and verified evidence for this switch.
export function planRecipientChange(scope: SupplyPair, input: RecipientChange): RecipientChangePlan {
  const { consumption, production, cancellation, contract, newContract, priorStart, keepProduction, source } = input
  if (!scope.consumptionId?.trim() || scope.consumptionId !== scope.consumptionId.trim()
    || scope.consumptionId === scope.productionId) throw new Error('production_notice_distinct_points_required')
  if (typeof keepProduction !== 'boolean' || !['contract','obligation','other'].includes(source)
    || production === undefined) throw new Error('recipient_change_evidence_required')
  checkEnd(scope, consumption, 'Z05L', scope.consumptionId)
  const consumptionEnd = consumption.date
  if (production) {
    checkEnd(scope, production, 'Z05L', scope.productionId)
    if (production.date !== consumptionEnd || source === 'other') throw new Error('recipient_change_end_mismatch')
  }
  if (cancellation) {
    checkEnd(scope, cancellation, 'Z05C', scope.productionId)
    if (!production || cancellation.reference !== production.reference || cancellation.date !== production.date) {
      throw new Error('recipient_change_original_required')
    }
  }
  if (source === 'contract') {
    if (!contract || newContract) throw new Error('recipient_change_contract_conflict')
    checkProductionScope(scope, contract)
    if (strictIsoDate(contract.start) > consumptionEnd || (contract.lastDay !== null && strictIsoDate(contract.lastDay) < consumptionEnd)) {
      throw new Error('recipient_change_contract_not_current')
    }
  } else if (contract) throw new Error('recipient_change_contract_conflict')
  if (newContract) {
    checkProductionScope(scope, newContract)
    if (!keepProduction || newContract.date !== consumptionEnd) throw new Error('recipient_change_contract_conflict')
  }

  if (priorStart) {
    checkProductionScope(scope, priorStart)
    if (!newContract || priorStart.date !== newContract.date || !['Z03L','Z03LK','Z09D'].includes(priorStart.code)
      || (source === 'other' && priorStart.code !== 'Z03L')) throw new Error('recipient_change_start_mismatch')
  }

  const review = (reason: ReviewReason, contactGridOwner: boolean): RecipientChangePlan =>
    ({ consumptionEnd, production:'review', reason, contactGridOwner, notices:[] })
  // Z05C withdraws the network end. It does not extend the obligation beyond supply.
  if (cancellation && source === 'obligation' && !newContract) {
    return { consumptionEnd, production: 'review', reason: 'new_contract_required', contactCustomer: true, contactGridOwner: false, notices: [] }
  }
  if (cancellation || (source === 'contract' && !production)) return { consumptionEnd, production:'keep', notices:[] }
  if (source === 'obligation' && !production) return review('missing_production_end', true)
  if (!keepProduction) {
    return production ? { consumptionEnd, production:'end', productionEnd:production.date, notices:[] }
      : { consumptionEnd, production:'unchanged', notices:[] }
  }
  if (source === 'contract') return review('conflicting_production_end', true)
  if (!newContract) return review('new_contract_required', false)
  if (priorStart === undefined) throw new Error('production_notice_history_required')
  const waiting = production ? 'await_z05c' : 'await_z04l'
  if (priorStart) return { consumptionEnd, production:waiting, notices:[] }
  const notices = planProductionNotice(scope, { ...newContract, source, kind:'start' })
  const notice = notices[0]
  const deadline = notice.code === 'Z03L' ? notice.deadline : newContract.date
  if (strictIsoDate(input.today) > deadline) return review('deadline_passed', false)
  return { consumptionEnd, production:waiting, notices }
}
