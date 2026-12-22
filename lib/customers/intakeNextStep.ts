import type { CustomerIntakeDecision } from '@/lib/customer-operations/customerIntakeOrchestrator'

export type IntakeNextStep = { status: 'ready' | 'waiting' | 'action_needed'; messages: string[] }

/** What staff are told about the supplier switch right after a registration: never "waiting" unless something was sent. */
export function intakeNextStep(decision: Pick<CustomerIntakeDecision, 'state' | 'adminMessage' | 'blockers'> | null | undefined): IntakeNextStep | null {
  if (!decision) return null
  const messages = Array.from(new Set(decision.blockers.map((item) => item.message).filter(Boolean)))
  switch (decision.state) {
    case 'facility_lookup_waiting_response':
      return { status: 'waiting', messages: ['Uppgifter är begärda från nätägaren. Bytet fortsätter när svaret har kommit.'] }
    case 'supplier_switch_waiting_response':
      return { status: 'waiting', messages: ['Leverantörsbytet är skickat och väntar på svar från nätägaren.'] }
    case 'ready_for_supplier_switch':
      return { status: 'ready', messages: ['Allt som behövs finns. Leverantörsbytet kan starta.'] }
    case 'active_supply':
      return { status: 'ready', messages: [decision.adminMessage] }
    default:
      return { status: 'action_needed', messages: messages.length > 0 ? messages : [decision.adminMessage] }
  }
}
