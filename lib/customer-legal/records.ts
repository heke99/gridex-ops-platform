// Registrering av kund- och lagkrav (steg 13) per bolag. Allt går genom
// SQL-funktionerna i 20261212510000_customer_legal_records.sql, som prövar att
// kunden hör till bolaget, tillåter bara minsta data per slag och skriver
// revisionslogg. Rättslig grund: rättslig förpliktelse (GDPR art. 6.1 c).
import { scopedSelect } from '@/lib/customer-legal/db'
import { strictIsoDate } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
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

function noticeBasis(kind: CustomerLegalKind, occurredOn: string) {
  if (kind === 'contract_end_notice') return contractEndNoticeBasis(occurredOn)
  // C04/C08 concern the notification itself, even if the remedy period ends later.
  if (kind === 'social_services_notice' && strictIsoDate(occurredOn, 'occurredOn') < '2027-01-01') {
    return 'ellagen (1997:857) 11 kap. 3 §'
  }
  return CUSTOMER_LEGAL_BASIS[kind]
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
      occurredOn: input.occurredOn, dueBy: input.dueBy ?? null, details: input.details, legalBasis: noticeBasis(input.kind, input.occurredOn),
    },
    p_actor_user_id: input.actorUserId,
  })
  // Two cron workers can receive the same candidate before either records the handoff.
  // Never treat a different notice or a closed record as this worker's receipt.
  if (error?.code === '23505' && input.kind === 'contract_end_notice' && input.contractId &&
      input.actorUserId === null && input.meteringPointId == null && input.dueBy &&
      input.details.channel === 'manual_review_required' && typeof input.details.contractEndsOn === 'string' &&
      typeof input.details.noticeReference === 'string' && input.details.noticeReference) {
    const existing = await scopedSelect(input.companyId, 'customer_legal_records', 'id,details')
      .eq('kind', input.kind).eq('customer_id', input.customerId).eq('contract_id', input.contractId)
      .eq('occurred_on', input.occurredOn).eq('due_by', input.dueBy)
      .eq('legal_basis', contractEndNoticeBasis(input.occurredOn))
      .is('metering_point_id', null).is('created_by', null).is('closed_at', null).limit(2)
    const row: unknown = existing.data?.[0]
    if (!existing.error && existing.data?.length === 1 && row && typeof row === 'object' &&
        'id' in row && typeof row.id === 'string' && row.id && 'details' in row) {
      const details = row.details
      if (details && typeof details === 'object' &&
          'noticeReference' in details && details.noticeReference === input.details.noticeReference &&
          'channel' in details && details.channel === input.details.channel &&
          'contractEndsOn' in details && details.contractEndsOn === input.details.contractEndsOn) return row.id
    }
  }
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
