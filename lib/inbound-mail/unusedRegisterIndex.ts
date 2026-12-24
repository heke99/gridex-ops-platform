import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import type { parseUna } from '@/lib/ediel/core/una'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import type { prodatRegisterGroups, ProdatRegisterProblem } from '@/lib/ediel/prodat/prodatRegisterGroups'

type Grouping = ReturnType<typeof prodatRegisterGroups>
type Una = ReturnType<typeof parseUna>

/** Z14 and Z15 do not use field 258, so a C829 on the only register of an installation is ignored on receipt,
 * also a malformed one (GR.15; PRODAT-MOTT-258-EXTRA for Z15; FK-PF-Z14V-258, FK-PF-Z14VH-258, FK-PF-Z14N-258: an extra X alone gives no
 * negative APERAK). Z14N does not use the installation (209) either. Without one, the unused C829 is the only
 * thing that asks for it, so that question falls away too. */
export function isUnusedRegisterProblem(grouping: Grouping, problem: ProdatRegisterProblem, messageCode: string, una: Una) {
  const group = grouping.groups[problem.lineIndex]
  if (!['Z14', 'Z15'].includes(messageCode) || group?.registerCount !== 1) return false
  if (['single_register_must_omit_C829', 'invalid_C829_indicator_or_index'].includes(problem.reason)) return true
  return messageCode === 'Z14' && problem.reason === 'register_requires_explicit_object_identity'
    && group.itemId === null && segmentComposite(group.segments[0], 3, una).length === 1
    && prodatCharacteristicValues('223', group.segments, una).join() === 'Z96'
}

/** Register problems that may stop the choice of rule profile. Repeated registers and a missing installation
 * still stop it. */
export function blockingRegisterProblems(grouping: Grouping, messageCode: string, una: Una) {
  return grouping.problems.filter(problem => !isUnusedRegisterProblem(grouping, problem, messageCode, una))
}
