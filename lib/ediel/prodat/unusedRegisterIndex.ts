import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import type { parseUna } from '@/lib/ediel/core/una'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import type { prodatRegisterGroups, ProdatRegisterProblem } from '@/lib/ediel/prodat/prodatRegisterGroups'

type Grouping = ReturnType<typeof prodatRegisterGroups>
type Una = ReturnType<typeof parseUna>

/** Field 258 (C829) never rejects a received message (GR.15). On the only register of an installation it is not used and is
 * ignored on receipt, also a malformed one (PRODAT-MOTT-258-EXTRA for Z15; FK-PF-Z14V-258, FK-PF-Z14VH-258, FK-PF-Z14N-258,
 * FK-PF-Z02L-258, FK-PF-Z04C-258, FK-PF-Z05L-258, FK-PF-Z05C-258). Z04 may repeat an installation, one LIN per register, and a
 * wrong register number there is only noted. No other code here may repeat one. Z14N does not use the installation (209) either.
 * Without one, the unused C829 is the only thing that asks for it, so that question falls away too. */
export function isUnusedRegisterProblem(grouping: Grouping, problem: ProdatRegisterProblem, messageCode: string, una: Una) {
  const group = grouping.groups[problem.lineIndex]
  if (!['Z02', 'Z04', 'Z05', 'Z14', 'Z15'].includes(messageCode) || !group) return false
  if (messageCode === 'Z04' && problem.fieldNumber === '258') return true
  if (group.registerCount !== 1) return false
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
