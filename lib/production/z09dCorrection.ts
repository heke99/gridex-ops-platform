import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { checkProductionScope, type ProductionScope } from './noticePlan'
import { planZ09D, z09dFields, type AgreementNotice, type Z09DFields, type Z09DPlan } from './z09dPlan'

type Contract = ProductionScope & { contractId: string; reference: string }
type Original = Contract & {
  code: 'Z09D'
  origin: 'Z03L' | 'Z03LK' | 'Z09D'
  sent: boolean
  corrected: boolean
  fields: Z09DFields
}

// PM.17. The source and its correction history must be verified before planning.
// A reversal copies the wire day, including an end already at exclusive midnight.
// The optional second proposal has its own date, BRP and notice window.
export function planZ09dCorrection(
  scope: Contract & { productionBrp: string },
  original: Original,
  replacement?: { notice: AgreementNotice; today: string },
): { reverse: Z09DFields; then?: Z09DPlan } {
  checkProductionScope(scope, original)
  for (const key of ['contractId', 'reference'] as const) {
    if (!scope[key]?.trim() || scope[key] !== scope[key].trim() || scope[key] !== original[key]) {
      throw new Error('production_correction_source_mismatch')
    }
  }
  if (original.code !== 'Z09D' || original.sent !== true || original.corrected !== false ||
      !['Z03L', 'Z03LK', 'Z09D'].includes(original.origin)) {
    throw new Error('production_correction_history_required')
  }

  const fields = original.fields
  const start = Object.hasOwn(fields, '210')
  if (start === Object.hasOwn(fields, '211') || (start && original.origin !== 'Z09D') ||
      typeof fields['262'] !== 'string' || fields['262'] !== scope.productionBrp) {
    throw new Error('production_correction_fields_mismatch')
  }
  const stamp = start ? fields['210'] : fields['211']
  if (typeof stamp !== 'string' || !/^\d{8}0000$/.test(stamp)) {
    throw new Error('production_correction_midnight_required')
  }
  const day = stamp.slice(0, 4) + '-' + stamp.slice(4, 6) + '-' + stamp.slice(6, 8)
  const reverse = z09dFields(start ? 'end' : 'start', day, fields['262'])
  if (!replacement) return { reverse }

  const { notice, today } = replacement
  if (notice.kind !== (start ? 'start' : 'end') || (notice.kind === 'end' && notice.origin !== original.origin)) {
    throw new Error('production_correction_origin_mismatch')
  }
  const newDay = notice.kind === 'start' ? strictIsoDate(notice.date) : addCalendarDays(strictIsoDate(notice.lastDay), 1)
  if (newDay === day) throw new Error('production_correction_date_unchanged')
  return { reverse, then: planZ09D(scope, notice, today) }
}
