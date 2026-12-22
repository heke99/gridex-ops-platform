/**
 * The information about the right of withdrawal and the model form (lag 2005:59 2 kap. 2 § and 4 §):
 * the approved standard text always stands; a company may only add to it. The database holds the same
 * rule (gridex_guard_withdrawal_text_v1, gridex_withdrawal_document_problem_v1).
 */
export const WITHDRAWAL_TEXT_MODULES = ['withdrawal_right', 'withdrawal_form'] as const

export const isWithdrawalTextModule = (moduleKey: string) => (WITHDRAWAL_TEXT_MODULES as readonly string[]).includes(moduleKey)

export const WITHDRAWAL_STANDARD_REQUIRED =
  'Ångerrätt och Ångerblankett kan inte ersättas av en egen hel text. Välj standardtexten, med eller utan tillägg. Utan standardtexten kan signeringslänkar inte skickas.'

export type WithdrawalTextProblem = 'own_text' | 'missing' | 'outdated' | 'company_details'

/** Why signing links are refused for a published offer, and what to do. */
export const WITHDRAWAL_PROBLEM_MESSAGES: Record<WithdrawalTextProblem, string> = {
  own_text: 'Signeringslänkar kan inte skickas, eftersom ångertexten är bolagets egen hela text. Välj standardtexten, med eller utan tillägg, och publicera om erbjudandet.',
  missing: 'Signeringslänkar kan inte skickas, eftersom villkoren saknar information om ångerrätt eller ångerblankett. Publicera om erbjudandet.',
  outdated: 'Signeringslänkar kan inte skickas, eftersom villkoren har en äldre ångertext. Publicera om erbjudandet.',
  company_details: 'Signeringslänkar kan inte skickas, eftersom ångertexten saknar bolagets namn, adress eller e-post. Fyll i uppgifterna på bolaget och publicera om erbjudandet.',
}

export function withdrawalProblemMessage(problem: string | null | undefined): string | null {
  if (!problem) return null
  return Object.hasOwn(WITHDRAWAL_PROBLEM_MESSAGES, problem)
    ? WITHDRAWAL_PROBLEM_MESSAGES[problem as WithdrawalTextProblem] : WITHDRAWAL_PROBLEM_MESSAGES.outdated
}
