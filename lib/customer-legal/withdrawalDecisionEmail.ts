// Beskedet till kunden om ångern gäller eller inte. Ett mejl per beslut.
import type { ContractWithdrawal } from '@/lib/customer-contracts/withdrawalDecision'
import type { PortalWithdrawalContract } from '@/lib/customer-legal/portalWithdrawal'
import { escapeHtml, queueWithdrawalEmail, withdrawalEmailErrorText, type WithdrawalEmailOutcome } from '@/lib/customer-legal/withdrawalEmail'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export const WITHDRAWAL_DECISION_EMAIL_TYPE = 'withdrawal.decision'

type DecidedWithdrawal = ContractWithdrawal & { decision: NonNullable<ContractWithdrawal['decision']> }

const EVENT_TEXT: Record<WithdrawalEmailOutcome, string> = {
  queued: 'Beskedet om ångern köades till kundens e-post.',
  held: 'Beskedet om ångern väntar: bolagets avsändardomän är inte verifierad. Skicka det per post enligt uppgiften.',
  no_email: 'Kunden saknar e-postadress. Skicka beskedet om ångern per post.',
  failed: 'Beskedet om ångern kunde inte köas. Skicka det till kunden på annat sätt.',
}

export function withdrawalDecisionText(contract: Pick<PortalWithdrawalContract, 'status' | 'contract_name' | 'actual_start_at' | 'actual_start_date'>, withdrawal: DecidedWithdrawal, includeReason: boolean, today: string): { subject: string; paragraphs: string[] } {
  const name = contract.contract_name?.trim() || 'Elavtal', { decision } = withdrawal
  const reason = includeReason && decision.reason ? [`Skäl: ${decision.reason}`] : []
  if (decision.decision === 'invalid') {
    return { subject: 'Besked: ångern gäller inte', paragraphs: [
      `Vi har prövat ditt meddelande från ${withdrawal.receivedOn} om att ångra avtalet ${name}. Ångern gäller inte. ${contract.status === 'signed' || contract.status === 'active' ? 'Avtalet fortsätter att gälla.' : ''}`.trim(),
      ...reason,
      'Tycker du att beslutet är fel kan du svara oss. Du kan också få hjälp av kommunens konsumentvägledning eller Allmänna reklamationsnämnden (ARN).',
    ] }
  }
  const ended = contract.status === 'cancelled'
  const last = (days: Array<string | null>) => days.filter(Boolean).sort().at(-1)
  const due = last(withdrawal.refunds.filter((refund) => refund.status === 'open').map((refund) => refund.dueOn))
  // Nobody knows yet whether the customer has paid: staff have a task with the same last day.
  const checkDue = last(withdrawal.paymentChecks.map((check) => check.dueOn))
  return { subject: 'Besked: ångern gäller', paragraphs: [
    `Du har ångrat avtalet ${name}. Vi tog emot ditt meddelande ${withdrawal.receivedOn} och ångern gäller.${ended ? ' Avtalet är avslutat.' : ''}`,
    ...reason,
    ...(contract.actual_start_at || contract.actual_start_date ? [] : ['Vi fortsätter inte med bytet till oss.']),
    'Fullmakten som du lämnade med avtalet är återkallad.',
    ...(ended ? [] : ['Vi avslutar leveransen och skickar ett särskilt besked om du ska betala något för el som levererades innan du ångrade dig.']),
    ...(due ? [due >= today ? `Det du har betalat enligt avtalet betalar vi tillbaka senast ${due}.` : 'Det du har betalat enligt avtalet betalar vi tillbaka så snart som möjligt.'] : []),
    ...(checkDue ? [`Vi kontrollerar om du har betalat ${due ? 'fler fakturor' : 'någon faktura'} enligt avtalet. ${ended ? 'Har du det betalar vi tillbaka det du har betalat enligt avtalet' : 'Har du betalat för mycket betalar vi tillbaka det'} ${checkDue >= today ? `senast ${checkDue}` : 'så snart som möjligt'}.`] : []),
  ] }
}

export async function queueWithdrawalDecisionEmail(input: {
  companyId: string
  contract: PortalWithdrawalContract
  customerName: string | null
  to: string | null
  actorUserId: string
  withdrawal: DecidedWithdrawal
  includeReason: boolean
}): Promise<WithdrawalEmailOutcome> {
  const { companyId, contract, withdrawal } = input
  return queueWithdrawalEmail({
    companyId, customerId: contract.customer_id, contractId: contract.id, caseId: withdrawal.caseId, actorUserId: input.actorUserId, to: input.to,
    emailType: WITHDRAWAL_DECISION_EMAIL_TYPE, idempotencyKey: `withdrawal-decision:${withdrawal.decision.id}`,
    metadata: { source: 'withdrawal_decision', decision: withdrawal.decision.decision },
    content: async () => {
      const { subject, paragraphs } = withdrawalDecisionText(contract, withdrawal, input.includeReason, stockholmDateForInstant(new Date()))
      const intro = `Hej${input.customerName ? ` ${input.customerName}` : ''}, här är vårt besked om din ånger.`
      return { subject, intro, body: paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join(''), text: [intro, ...paragraphs].join('\n\n') }
    },
    recordEvent: async (state, error) => {
      try {
        const { error: insertError } = await (tenantDb(companyId).from('customer_case_events').insert({
          customer_case_id: withdrawal.caseId, customer_id: contract.customer_id, event_type: 'withdrawal_decision_email', event_status: state === 'queued' ? 'success' : 'warning',
          message: EVENT_TEXT[state], payload: { decisionId: withdrawal.decision.id, state, error: error ?? null }, created_by: input.actorUserId,
        }) as unknown as PromiseLike<{ error: unknown }>)
        if (insertError) console.warn('[withdrawal] decision e-mail event not recorded', withdrawalEmailErrorText(insertError))
      } catch (eventError) {
        console.warn('[withdrawal] decision e-mail event not recorded', withdrawalEmailErrorText(eventError))
      }
    },
  })
}
