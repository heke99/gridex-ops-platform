import { param } from '@/lib/ediel/rules/registry'

export function z01ResponseMinutesAt(at: Date): number {
  if (param('Z02-SVAR-FRIST', 'enhet', at) !== 'minuter') throw new Error('canonical_z01_business_response_deadline_missing')
  return param('Z02-SVAR-FRIST', 'langd', at)
}
