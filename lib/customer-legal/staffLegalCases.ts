import 'server-only'
import { socialServicesNoticeGaps, type SocialServicesNotice } from '@/lib/customer-legal/obligations'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { StaffLegalCaseError, type EstateDetails, type SocialServicesInput, type SocialServicesMeasure, type StaffLegalCase, type StaffLegalCaseKind } from '@/lib/customer-legal/staffLegalCaseForm'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

// J6: staff register a dödsbo/konkursbo and a notice to the socialnämnd. The records are read by the estate block of new
// contracts (gridex_block_contract_for_open_estate_v1, estateGate) and by the disconnection request (socialServicesGaps).
// The caller has verified the staff permission in the company; the database binds the customer to the company again.

/** What staff should know when the notice does not meet the statutory order; the record is still kept as it happened. */
export function socialServicesWarning(notice: SocialServicesNotice): string | null {
  return socialServicesNoticeGaps({ consumer: true, notice }).includes('underrattelse_ej_samtidig')
    ? 'Underrättelsen skickades inte samma dag som betalningsuppmaningen. Lagen kräver att det sker samtidigt, så avbrott kan inte begäras med det här underlaget.'
    : null
}

function legalCaseError(error: { code?: string; message?: string }): Error {
  const message = error.message ?? ''
  if (message.includes('customer_legal_records_open_estate_uidx')) return new StaffLegalCaseError('Kunden har redan ett öppet dödsbo eller konkursbo. Uppdatera det i stället.')
  if (message.includes('customer_legal_records_identity')) return new StaffLegalCaseError('Det finns redan ett ärende med samma datum. Öppna det igen om det avslutades av misstag.')
  if (message.includes('customer_legal_record_not_found') || message.includes('customer_legal_customer_not_in_company')) return new StaffLegalCaseError('Ärendet hittades inte för kunden.')
  if (message.includes('customer_legal_record_closed')) return new StaffLegalCaseError('Ärendet är avslutat. Öppna det igen innan du ändrar det.')
  if (message.includes('customer_legal_invalid_input')) return new StaffLegalCaseError('Uppgifterna är inte fullständiga. Kontrollera dem och försök igen.')
  return new Error(message || 'customer_legal_case_failed')
}

export async function listStaffLegalCases(companyId: string, customerId: string): Promise<StaffLegalCase[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_legal_records', 'id,kind,contract_id,occurred_on,closed_at,details')
    .eq('customer_id', customerId).in('kind', ['estate_case', 'social_services_notice'])
    .order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).limit(50)
  if (error) throw error
  return ((data ?? []) as unknown as Array<{ id: string; kind: StaffLegalCaseKind; contract_id: string | null; occurred_on: string; closed_at: string | null; details: Record<string, unknown> | null }>)
    .map((row) => ({ id: row.id, kind: row.kind, contractId: row.contract_id, occurredOn: String(row.occurred_on).slice(0, 10), closedAt: row.closed_at, details: row.details ?? {} }))
}

export async function registerEstateCase(input: { companyId: string; customerId: string; actorUserId: string; notifiedOn: string; details: EstateDetails }): Promise<string> {
  try {
    return await recordCustomerLegalEvent({ companyId: input.companyId, kind: 'estate_case', customerId: input.customerId,
      occurredOn: input.notifiedOn, details: input.details, actorUserId: input.actorUserId })
  } catch (error) { throw legalCaseError(error as Error) }
}

/** The notice concerns one contract and its metering point; both come from the stored contract, never from the form. */
export async function registerSocialServicesNotice(input: { companyId: string; customerId: string; contractId: string; actorUserId: string; notice: SocialServicesInput }): Promise<string> {
  if (!isUuid(input.contractId)) throw new StaffLegalCaseError('Välj avtalet som skulden gäller.')
  const customer = await tenantSelect(input.companyId, 'customers', 'customer_type').eq('id', input.customerId).maybeSingle()
  if (customer.error) throw customer.error
  if ((customer.data as { customer_type?: string } | null)?.customer_type !== 'private') throw new StaffLegalCaseError('Socialnämnden underrättas bara för konsumenter.')
  const contract = await tenantSelect(input.companyId, 'customer_contracts', 'id,metering_point_id')
    .eq('id', input.contractId).eq('customer_id', input.customerId).maybeSingle()
  if (contract.error) throw contract.error
  const row = contract.data as { id: string; metering_point_id: string | null } | null
  if (!row) throw new StaffLegalCaseError('Avtalet hittades inte för kunden.')
  if (!row.metering_point_id) throw new StaffLegalCaseError('Avtalet saknar koppling till en mätpunkt. Koppla avtalet till anläggningens mätpunkt först.')
  const { notifiedOn, ...details } = input.notice
  try {
    return await recordCustomerLegalEvent({ companyId: input.companyId, kind: 'social_services_notice', customerId: input.customerId,
      contractId: row.id, meteringPointId: row.metering_point_id, occurredOn: notifiedOn, details, actorUserId: input.actorUserId })
  } catch (error) { throw legalCaseError(error as Error) }
}

/** The open or closed case of exactly this customer in this company; the database locks and checks it again. */
export async function manageStaffLegalCase(input: {
  companyId: string; customerId: string; recordId: string; actorUserId: string
  change: { action: 'close' | 'reopen' } | { action: 'update'; kind: StaffLegalCaseKind; details: EstateDetails | SocialServicesMeasure }
}): Promise<boolean> {
  if (!isUuid(input.recordId)) throw new StaffLegalCaseError('Ärendet hittades inte för kunden.')
  const stored = await tenantSelect(input.companyId, 'customer_legal_records', 'id,kind').eq('id', input.recordId).eq('customer_id', input.customerId).maybeSingle()
  if (stored.error) throw stored.error
  const kind = (stored.data as { kind?: string } | null)?.kind
  if (!kind || (input.change.action === 'update' && input.change.kind !== kind)) throw new StaffLegalCaseError('Ärendet hittades inte för kunden.')
  const { data, error } = await (supabaseService.rpc as unknown as (name: string, args: Record<string, unknown>) =>
    PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>)('gridex_manage_customer_legal_case_v1', {
    p_company_id: input.companyId, p_record_id: input.recordId, p_action: input.change.action,
    p_details: input.change.action === 'update' ? input.change.details : {}, p_actor_user_id: input.actorUserId,
  })
  if (error) throw legalCaseError(error)
  return data === true
}
