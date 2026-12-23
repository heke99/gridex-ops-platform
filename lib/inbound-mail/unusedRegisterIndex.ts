import type { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'

/** Register problems that may stop the choice of rule profile. Z15 does not use
 * field 258, so a well-formed C829 on the only register of an installation is
 * ignored on receipt (PRODAT-MOTT-258-EXTRA: Z15C, Z15V, Z15VH). Repeated
 * registers, malformed values and a missing installation still stop it. */
export function blockingRegisterProblems(grouping: ReturnType<typeof prodatRegisterGroups>, messageCode: string) {
  return grouping.problems.filter(problem => !(messageCode === 'Z15'
    && problem.reason === 'single_register_must_omit_C829' && grouping.groups[problem.lineIndex]?.registerCount === 1))
}
