import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { parseContractEndedBy } from '@/lib/customer-contracts/endedBy'

/**
 * N35: ellagen 9 kap. 23 c § / elmarknadslagen 12 kap. 25 §. The supplier may not terminate a supply
 * contract while the circumstance it relies on is the subject of a complaint the supplier has not
 * answered, or of out-of-court dispute resolution, unless the customer acted for an improper purpose.
 *
 * What blocks is decided in the database (gridex_supplier_termination_blockers_v1), and a trigger on
 * the contract events refuses the termination there too. The customer's own termination is never stopped.
 */

/** The supplier's termination as its own event type (T26/J03). */
const SUPPLIER_TERMINATION_EVENT = 'supplier_termination_withdrawal'
const TERMINATION_EVENTS = new Set<string>(['termination_notice_received', 'terminated', 'cancelled', SUPPLIER_TERMINATION_EVENT])
/** Reasons that by themselves mean that the customer ends the contract. */
const CUSTOMER_REASONS = new Set<string>(['switch_supplier', 'stop_supply', 'move_out'])
/** Only a concluded contract can be terminated; an unsigned draft is just withdrawn. */
const CONCLUDED_STATUSES = new Set<string>(['signed', 'active'])

export type TerminationInitiator = 'customer' | 'supplier'
export type TerminationInitiatorMetadata = { termination_initiator?: TerminationInitiator; supplier_termination_ground?: string }
type Blocker = { case_id: string; kind: 'dispute' | 'complaint'; title: string; opened_at: string }

export const SUPPLIER_TERMINATION_BLOCKED_MESSAGE =
  'Vi får inte säga upp avtalet medan kunden väntar på svar på ett klagomål om grunden, eller medan grunden prövas av till exempel Allmänna reklamationsnämnden.'
export const TERMINATION_ANSWERS_DIFFER_MESSAGE =
  'Du har angett olika svar på vem som avslutar avtalet. Välj samma svar på båda ställena, eller ladda om sidan, och försök igen. Ingenting är registrerat.'
export const TERMINATION_INITIATOR_REQUIRED_MESSAGE =
  'Ange vem som säger upp avtalet. Kunden har ett obesvarat klagomål eller en pågående tvist, och då får vi inte alltid säga upp avtalet. Är det kunden som säger upp avtalet väljer du ”Kunden”; det går alltid att registrera.'
/** For the steps that end contracts without a place to state the initiator (archive, rejection). */
export const END_CONTRACTS_FIRST_MESSAGE =
  'Kunden har ett gällande avtal och ett obesvarat klagomål eller en pågående tvist. Avsluta först avtalet under ”Avsluta kundrelation manuellt” eller på avtalet, och ange där vem som säger upp det. Därefter går det att fortsätta här.'
const CHECK_FAILED_MESSAGE = 'Det gick inte att kontrollera om kunden har ett obesvarat klagomål eller en pågående tvist. Uppsägningen är inte registrerad. Försök igen.'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

/** The controlled Swedish error when the database refuses the supplier's termination, else null. */
export function supplierTerminationRefusal(error: unknown): Error | null {
  const message = error && typeof error === 'object' ? String((error as { message?: unknown }).message ?? '') : ''
  if (message.includes('supplier_termination_blocked_by_complaint')) return new Error(SUPPLIER_TERMINATION_BLOCKED_MESSAGE)
  return message.includes('supplier_termination_initiator_required') ? new Error(TERMINATION_INITIATOR_REQUIRED_MESSAGE) : null
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

async function blockers(scope: { companyId: string; customerId: string; contractId: string }): Promise<Blocker[]> {
  const { data, error } = await rpc('gridex_supplier_termination_blockers_v1', {
    p_company_id: scope.companyId, p_customer_id: scope.customerId, p_customer_contract_id: scope.contractId,
  })
  if (error || !Array.isArray(data)) {
    console.error('[contracts] supplier termination check failed', { companyId: scope.companyId, contractId: scope.contractId, error: error?.message })
    throw new Error(CHECK_FAILED_MESSAGE)
  }
  return data as Blocker[]
}

function blockedMessage(found: Blocker[]): string {
  const list = found.slice(0, 5).map((row) => `”${row.title}” (${row.kind === 'dispute' ? 'pågående tvist' : 'obesvarat klagomål'})`).join(', ')
  return `${SUPPLIER_TERMINATION_BLOCKED_MESSAGE} Det gäller: ${list}${found.length > 5 ? ` och ${found.length - 5} till` : ''}. ` +
    'Svara kunden i ärendet eller invänta att tvisten avgörs. Gäller ärendet något annat än grunden, eller är det inlämnat i otillbörligt syfte, anger du det med en motivering vid grunden för vår uppsägning.'
}

/**
 * Called before a termination is registered from the customer card. Returns the event metadata that
 * tells whose termination it is, or throws a Swedish refusal. `eventType` null: nothing terminates.
 */
export async function checkSupplierTermination(input: {
  companyId: string
  customerId: string
  contractId: string
  eventType: string | null
  formData: FormData
  actorUserId: string
}): Promise<TerminationInitiatorMetadata> {
  const { eventType, formData } = input
  if (!eventType || !TERMINATION_EVENTS.has(eventType)) return {}
  // "Vem avslutar avtalet" (endedBy.ts) is the same question. Its supplier answer requires a registered
  // termination, which was checked when it was registered; a switch is the customer's own act.
  const endedBy = parseContractEndedBy(formData.get('ended_by'))
  const ended = endedBy && (endedBy === 'supplier' ? 'supplier' : 'customer')
  const stated = text(formData, 'termination_initiator')
  if ((stated === 'customer' || stated === 'supplier') && ((ended && ended !== stated) || (eventType === SUPPLIER_TERMINATION_EVENT && stated === 'customer'))) {
    throw new Error(TERMINATION_ANSWERS_DIFFER_MESSAGE)
  }
  if (eventType === 'terminated' && ended) return {}
  // The registration has its own assessment of the ground (C01/C05). Ours is only saved when staff made
  // one here; the database refuses an unanswered complaint either way.
  if (eventType === SUPPLIER_TERMINATION_EVENT && !text(formData, 'complaint_assessment')) return {}
  const chosen = stated || ended
  const supplier = chosen === 'supplier' || eventType === SUPPLIER_TERMINATION_EVENT
  if (!supplier) {
    if (chosen === 'customer') return { termination_initiator: 'customer' }
    // "Uppsägning mottagen" is by definition received from the customer.
    if (eventType === 'termination_notice_received') return {}
    // The database asks the same question, so the event has to carry the answer.
    if (CUSTOMER_REASONS.has(text(formData, 'termination_reason'))) return { termination_initiator: 'customer' }
    // Nobody has said who terminates. The database stops it when a complaint or dispute is open.
    return {}
  }
  return checkSupplierGround(input)
}

async function checkSupplierGround(input: { companyId: string; customerId: string; contractId: string; formData: FormData; actorUserId: string }): Promise<TerminationInitiatorMetadata> {
  const { formData } = input
  // The supplier's own termination event states its ground in termination_ground (T26).
  const ground = text(formData, 'supplier_termination_ground') || text(formData, 'termination_ground')
  let found = await blockers(input)
  const assessment = text(formData, 'complaint_assessment')
  if (found.length > 0 && (assessment === 'unrelated' || assessment === 'improper_purpose')) {
    const reason = text(formData, 'complaint_assessment_reason')
    if (ground.length < 3) throw new Error('Ange grunden för vår uppsägning, så att det går att bedöma om kundens klagomål gäller samma sak.')
    if (reason.length < 10) throw new Error('Motivera bedömningen av kundens klagomål eller tvist med minst 10 tecken.')
    const { error } = await rpc('gridex_record_supplier_termination_assessment_v1', {
      p_company_id: input.companyId, p_customer_id: input.customerId, p_customer_contract_id: input.contractId,
      p_case_ids: found.map((row) => row.case_id), p_assessment: assessment, p_reason: reason, p_ground: ground,
      p_actor_user_id: input.actorUserId,
    })
    if (error) throw new Error('Bedömningen av kundens klagomål kunde inte sparas. Uppsägningen är inte registrerad. Ladda om kundkortet och försök igen.')
    found = await blockers(input)
  }
  if (found.length > 0) throw new Error(blockedMessage(found))
  return { termination_initiator: 'supplier', ...(ground ? { supplier_termination_ground: ground.slice(0, 2000) } : {}) }
}

async function concludedContractIds(companyId: string, customerId: string, contractId?: string): Promise<string[]> {
  let query = tenantSelect(companyId, 'customer_contracts', 'id').eq('customer_id', customerId).in('status', [...CONCLUDED_STATUSES])
  if (contractId) query = query.eq('id', contractId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []).map((row) => String((row as { id: unknown }).id))
}

/**
 * The manual close of the customer relationship ends every concluded contract at once, so the
 * initiator is always stated, and the supplier's own close passes the check for each contract.
 */
export async function checkCustomerRelationshipTermination(input: { companyId: string; customerId: string; formData: FormData; actorUserId: string }): Promise<TerminationInitiatorMetadata> {
  const chosen = text(input.formData, 'termination_initiator')
  if (chosen === 'customer') return { termination_initiator: 'customer' }
  if (chosen !== 'supplier') throw new Error('Ange vem som avslutar kundrelationen: kunden eller vi som elleverantör.')
  const ground = text(input.formData, 'supplier_termination_ground').slice(0, 2000)
  for (const contractId of await concludedContractIds(input.companyId, input.customerId)) await checkSupplierGround({ ...input, contractId })
  return { termination_initiator: 'supplier', ...(ground ? { supplier_termination_ground: ground } : {}) }
}

/** Before a rejection saves anything: the text to show when a contract cannot be ended this way, else null. */
export async function rejectionStoppedByComplaint(input: { companyId: string; customerId: string; contractId?: string }): Promise<string | null> {
  for (const contractId of await concludedContractIds(input.companyId, input.customerId, input.contractId)) {
    if ((await blockers({ ...input, contractId })).length > 0) return END_CONTRACTS_FIRST_MESSAGE
  }
  return null
}
