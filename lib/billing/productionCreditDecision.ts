export const PRODUCTION_CREDIT_TASK_TYPE = 'production_credit_review'

/** Bara en persons beslut stänger uppgiften, annars kan höjningen försvinna. */
export function needsProductionCreditDecision(task: { task_type: string | null; status: string | null }): boolean {
  return task.task_type === PRODUCTION_CREDIT_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status ?? '')
}

export const PRODUCTION_CREDIT_SAVED: readonly string[] = ['production_credit_whole', 'production_credit_own']

export const PRODUCTION_CREDIT_MESSAGES: Readonly<Record<string, string>> = {
  production_credit_whole: 'Höjningen är återförd till kundens saldo.',
  production_credit_own: 'Höjningen är kvar att betala på fakturan.',
  production_credit_decision_invalid: 'Ange en motivering på minst fem tecken.',
  production_credit_decision_forbidden: 'Du saknar behörighet att ändra fakturaunderlag i bolaget.',
  production_credit_task_not_found: 'Uppgiften hittades inte i bolaget.',
  production_credit_already_decided: 'Uppgiften är redan avgjord. Ladda om sidan.',
  production_credit_busy: 'Underlaget ändras just nu. Försök igen om en stund.',
}
