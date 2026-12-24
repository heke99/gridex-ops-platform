// Avtal och bolagets uppsägningar som väntar på ett godkänt aktörstest (NY.68, R5.18).
//
// Databasen avgör om något ska vänta, och den sparar begäran. Här finns bara läsningen och texterna.
// releaseWaitingNewBusiness.ts går vidare när testet är godkänt.
import { supabaseService } from '@/lib/supabase/service'
import { COMPANY_ENDING_WAITS_MESSAGE, ENDED_BY_NEEDED_MESSAGE } from './endedBy'

type Json = Record<string, unknown>
type Rpc = (name: string, args: Json) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc).call(supabaseService, name, args)
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}

/** Uppsägningen är sparad men inte gjord. */
export const TERMINATION_WAITING_MESSAGE = 'Uppsägningen är sparad men inte gjord, eftersom bolagets aktörstest inte är godkänt. Avtalet gäller fortfarande. Du får en uppgift när uppsägningen kan registreras.'
export const SIGNED_AGREEMENT_WAITING_MESSAGE = 'Det undertecknade avtalet är sparat. Avtalet är inte tecknat ännu, eftersom bolagets aktörstest inte är godkänt. Det tecknas av sig självt när testet är godkänt.'

export class SupplierTerminationWaitingError extends Error {
  constructor() { super(TERMINATION_WAITING_MESSAGE); this.name = 'SupplierTerminationWaitingError' }
}

export type NewBusinessWait = {
  /** Sant när bolaget inte får göra åtgärden nu. */
  held: boolean
  /** Den sparade begäran för avtalet, om en finns. */
  waiting: { id: string; status: string; requestedAt: string; requestKey: string } | null
}

export async function getNewBusinessWait(input: {
  companyId: string; customerId: string; contractId?: string | null
  action: 'contract_sign' | 'contract_terminate_by_company'
}): Promise<NewBusinessWait> {
  if (!input.companyId || !input.customerId) throw new Error('new_business_wait_scope_required')
  const { data, error } = await rpc('gridex_new_business_wait_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId ?? null, p_action: input.action,
  })
  if (error) throw Object.assign(new Error(error.message, { cause: error }), { code: error.code })
  const result = object(data), waiting = object(result.waiting)
  return {
    held: Boolean(result.hold),
    waiting: typeof waiting.id === 'string' && typeof waiting.requestedAt === 'string'
      ? { id: waiting.id, status: String(waiting.status), requestedAt: waiting.requestedAt, requestKey: String(waiting.requestKey) } : null,
  }
}

/**
 * Får kundens tecknade avtal avslutas härifrån? Svaret är null när det går, annars texten till handläggaren.
 * Kundens eget avslut och ett byte går alltid. Bolagets eget avslut väntar när aktörstestet inte är godkänt.
 */
export async function companyEndingRefusal(input: { companyId: string; customerId: string; contractId?: string | null; endedBy: string | null }): Promise<string | null> {
  if (input.endedBy === 'customer' || input.endedBy === 'switch') return null
  const { held } = await getNewBusinessWait({ ...input, action: 'contract_terminate_by_company' })
  if (!held) return null
  let query = supabaseService.from('customer_contracts').select('id').eq('company_id', input.companyId).eq('customer_id', input.customerId).in('status', ['signed', 'active'])
  if (input.contractId) query = query.eq('id', input.contractId)
  const { data, error } = await query.limit(1)
  if (error) throw error
  if (!data?.length) return null
  return input.endedBy === 'supplier' ? COMPANY_ENDING_WAITS_MESSAGE : ENDED_BY_NEEDED_MESSAGE
}

/** Kunden säger upp eller byter leverantör. Samma avslut eller arkivering som annars, men databasen får veta orsaken och stoppar det inte. */
export const endCustomerOnRequest = (input: {
  companyId: string; customerId: string; actorUserId: string; endedBy: 'customer' | 'switch'; mode: 'terminate' | 'archive'
  reason: string | null; moveOutDate?: string; note?: string; createFollowUpTask?: boolean
}) => rpc('gridex_end_customer_on_request_v1', {
  p_company_id: input.companyId, p_customer_id: input.customerId, p_actor_user_id: input.actorUserId, p_ended_by: input.endedBy, p_mode: input.mode, p_reason: input.reason,
  p_move_out_date: input.moveOutDate ?? null, p_note: input.note ?? null, p_create_follow_up_task: input.createFollowUpTask ?? false,
})
