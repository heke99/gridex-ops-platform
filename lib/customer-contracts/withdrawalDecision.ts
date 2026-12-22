// Personalens beslut om en ånger (20261224992000). Här finns typerna, texterna och reglerna för vad som visas.

export type WithdrawalDecision = 'valid' | 'invalid'

export type ContractWithdrawal = {
  caseId: string
  receivedOn: string
  /** Waits for a decision. */
  open: boolean
  /** Whether the message came within the 14 days. null: the period is not known. */
  withinDeadline: boolean | null
  decision: { id: string; decision: WithdrawalDecision; reason: string; decidedOn: string } | null
  refunds: Array<{ amountIncVat: string; dueOn: string | null; status: 'open' | 'paid' | 'cancelled' }>
  /** The invoices where staff still have to find out whether the customer has paid, and the last day of the law. */
  paymentChecks: Array<{ title: string; dueOn: string | null }>
}

export const WITHDRAWAL_FOLLOWUP_TASK_TYPE = 'customer_withdrawal_followup'
export const WITHDRAWAL_FOLLOWUP_DONE_MESSAGE = 'Uppgiften blir klar när du har beslutat om ångern gäller eller inte. Det gör du på avtalet på kundkortet, under Ånger.'

/** The contracts tab, where every withdrawal is registered and decided. */
export const withdrawalDecisionHref = (customerId: string) => `/admin/customers/${encodeURIComponent(customerId)}?tab=contracts#contracts`

/** The database refuses to close the task or the case before the decision. */
export function isWithdrawalDecisionRequiredError(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && /withdrawal_(followup|case)_requires_decision/.test(message)
}

const kronor = (value: string) => new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' }).format(Number(value))

export function contractWithdrawalSummary(withdrawal: ContractWithdrawal): string {
  const { decision } = withdrawal
  if (decision && !withdrawal.open) {
    return decision.decision === 'valid'
      ? `Kunden ångrade avtalet den ${withdrawal.receivedOn}. Beslut ${decision.decidedOn}: ångern gäller.`
      : `Kunden ville ångra avtalet den ${withdrawal.receivedOn}. Beslut ${decision.decidedOn}: ångern gäller inte.`
  }
  const start = `Kunden ångrade avtalet den ${withdrawal.receivedOn}.`
  if (withdrawal.withinDeadline === true) return `${start} Ångern kom inom fristen och gäller. Bekräfta den så att avtalet avslutas.`
  if (withdrawal.withinDeadline === null) return `${start} Ångern väntar på beslut.`
  return `${start} Ångern kom efter den ordinarie fristen eller så är fristen okänd. Pröva vilken ångerinformation kunden fick före underskriften. Saknas fullständig information kan kunden ångra sig upp till ett år efter fristen.`
}

/** Where staff register the payment: the billing tab of the customer card. */
export const customerRefundsPath = (customerId: string) => `/admin/customers/${customerId}?tab=billing-metering#aterbetalningar`

/** The customer's invoices on the customer card, where staff register a payment. */
export const customerInvoicesPath = (customerId: string) => `/admin/customers/${customerId}?tab=billing-metering#fakturor`

export function withdrawalRefundText(refund: ContractWithdrawal['refunds'][number]): string {
  const amount = kronor(refund.amountIncVat)
  if (refund.status === 'paid') return `${amount} är återbetalt till kunden.`
  if (refund.status === 'cancelled') return `Återbetalningen på ${amount} är avbruten.`
  return `Betala tillbaka ${amount} till kunden${refund.dueOn ? ` senast ${refund.dueOn}` : ''}. Registrera utbetalningen under Återbetalningar på kundkortet.`
}
