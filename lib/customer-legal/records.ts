// Registrering av kund- och lagkrav (steg 13) per bolag. Allt går genom
// SQL-funktionerna i 20261212510000_customer_legal_records.sql, som prövar att
// kunden hör till bolaget, tillåter bara minsta data per slag och skriver
// revisionslogg. Rättslig grund: rättslig förpliktelse (GDPR art. 6.1 c).
import { strictIsoDate } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type CustomerLegalKind =
  | 'withdrawal_request' | 'contract_end_notice' | 'dynamic_price_consent' | 'terms_change_notice'
  | 'final_invoice_watch' | 'preliminary_billing_watch' | 'grid_agreement_evidence' | 'social_services_notice' | 'estate_case'

export const CUSTOMER_LEGAL_BASIS: Readonly<Record<CustomerLegalKind, string>> = Object.freeze({
  withdrawal_request: 'Lag (2005:59) om distansavtal 2 kap. 10 a och 15 §§',
  contract_end_notice: 'SFS 2026:1281 12 kap. 11 §',
  dynamic_price_consent: 'SFS 2026:1281 12 kap. 23-24 §§; ellagen 9 kap. 23 b §',
  terms_change_notice: 'SFS 2026:1281 12 kap. 17 §',
  final_invoice_watch: 'SFS 2026:1281 12 kap. 9 §',
  preliminary_billing_watch: 'Elhandel 2025 K (H 26B s. 185)',
  grid_agreement_evidence: 'SFS 2026:1281 12 kap. 2-3 §§',
  social_services_notice: 'SFS 2026:1281 16 kap. 3 §',
  estate_case: 'Elmarknadshandboken 26B s. 26, 112-115',
})

// A01, Fristprövning 72 and Datumprov 23–24. The contract may expire after the law changes.
export function contractEndNoticeBasis(occurredOn: string) {
  return strictIsoDate(occurredOn, 'occurredOn') < '2027-01-01'
    ? 'ellagen (1997:857) 9 kap. 15 §'
    : CUSTOMER_LEGAL_BASIS.contract_end_notice
}

export async function recordCustomerLegalEvent(input: {
  companyId: string
  kind: CustomerLegalKind
  customerId: string
  contractId?: string | null
  meteringPointId?: string | null
  occurredOn: string
  dueBy?: string | null
  details: Record<string, string | number | boolean | null>
  actorUserId: string | null
}): Promise<string> {
  if (!input.companyId) throw new Error('customer_legal_company_required')
  const { data, error } = await rpc('gridex_record_customer_legal_event_v1', {
    p_company_id: input.companyId,
    p_kind: input.kind,
    p_record: {
      customerId: input.customerId, contractId: input.contractId ?? null, meteringPointId: input.meteringPointId ?? null,
      occurredOn: input.occurredOn, dueBy: input.dueBy ?? null, details: input.details, legalBasis: input.kind === 'contract_end_notice' ? contractEndNoticeBasis(input.occurredOn) : CUSTOMER_LEGAL_BASIS[input.kind],
    },
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(error.message ?? 'customer_legal_record_failed')
  return data as string
}

export async function closeCustomerLegalRecord(input: { companyId: string; recordId: string; actorUserId: string | null }): Promise<boolean> {
  if (!input.companyId) throw new Error('customer_legal_company_required')
  const { data, error } = await rpc('gridex_close_customer_legal_record_v1', {
    p_company_id: input.companyId, p_record_id: input.recordId, p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(error.message ?? 'customer_legal_close_failed')
  return data === true
}
