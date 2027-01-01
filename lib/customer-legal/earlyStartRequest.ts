// r4456: NY.12. Missing evidence always leaves the warning in place.
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { customerLegalAcceptanceCategoryForModule } from '@/lib/legal/customerDocumentPackage'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'
import { withdrawalLastDay } from '@/lib/time/withdrawalDeadline'
import { switchWithdrawalDeadline } from '@/lib/customer-operations/switchWithdrawal'
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

type Scope = { companyId: string; customerId: string; contractId: string }
type Offer = { text: string; version: number }

async function approvedText(): Promise<Offer | null> {
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.rpc('gridex_early_start_text_v1')
  return !error && typeof data?.text === 'string' && data.text.trim() &&
    Number.isSafeInteger(data.version) && data.version > 0 ? { text: data.text, version: data.version } : null
}

export async function getWebsiteEarlyStartOffer(input: { customerType: string; start: string }): Promise<Offer | null> {
  try {
    if (input.customerType !== 'private') return null
    const now = new Date()
    const last = withdrawalLastDay({ acceptedAt: now })
    const start = strictIsoDate(input.start)
    if (!last || start < currentStockholmCalendarDate(now) || start > last) return null
    return await approvedText()
  } catch { return null }
}

export async function readEarlyStartContracts(companyId: string | null | undefined, contracts: readonly string[]): Promise<Set<string>> {
  const ids = new Set(contracts.filter(Boolean))
  if (companyId && ids.size) {
    try {
      const { supabaseService } = await import('@/lib/supabase/service')
      const { data, error } = await supabaseService.rpc('gridex_early_start_contracts_v1', {
        p_company: companyId, p_contracts: [...ids],
      })
      if (!error && Array.isArray(data)) return new Set(data.filter(id => ids.has(id)))
    } catch { /* No confirmation. Do not suppress the warning. */ }
  }
  return new Set()
}

type SwitchRow = Pick<SupplierSwitchRequestRow, 'company_id' | 'contract_id' | 'customer_contract_id' | 'readiness_snapshot'>
// Resolve the current evidence on read. Historical snapshots stay unchanged.
export async function withEarlyStartEvidence<T extends SwitchRow>(rows: T[]) {
  const contracts = new Map<string, Set<string>>()
  for (const row of rows) {
    const id = row.customer_contract_id ?? row.contract_id
    if (!row.company_id || !id || row.readiness_snapshot?.contract_id !== id) continue
    const ids = contracts.get(row.company_id) ?? new Set<string>()
    ids.add(id)
    contracts.set(row.company_id, ids)
  }
  const found = new Map(await mapWithConcurrency([...contracts], 6, async ([company, ids]) =>
    [company, await readEarlyStartContracts(company, [...ids])] as const))
  return rows.map(row => {
    const id = row.customer_contract_id ?? row.contract_id
    return { ...row, earlyStartRecorded: Boolean(id && row.company_id && row.readiness_snapshot?.contract_id === id &&
      (!row.contract_id || row.contract_id === id) && found.get(row.company_id)?.has(id)) }
  })
}

export async function getEarlyStartOffer(scope: Scope, source: 'signing' | 'operator' = 'signing'): Promise<Offer | null> {
  try {
    const { companyId, customerId, contractId } = scope
    const { supabaseService: db } = await import('@/lib/supabase/service')
    const [customer, result, recorded] = await Promise.all([
      db.from('customers').select('id,company_id,customer_type').eq('company_id', companyId).eq('id', customerId).maybeSingle(),
      db.from('customer_contracts')
        .select('id,company_id,customer_id,customer_site_id,site_id,requested_start_mode,requested_start_date,expected_start_at,calculated_earliest_start_date,starts_at,signed_at,is_distance_agreement,signature_snapshot_sha256,withdrawal_information_sent_at,withdrawal_deadline_at')
        .eq('company_id', companyId).eq('customer_id', customerId).eq('id', contractId).maybeSingle(),
      readEarlyStartContracts(companyId, [contractId]),
    ])
    const c = result.data
    if (customer.error || customer.data?.customer_type !== 'private' || customer.data.id !== customerId ||
        customer.data.company_id !== companyId || result.error || !c || c.id !== contractId || c.company_id !== companyId ||
        c.customer_id !== customerId || recorded.has(contractId)) return null

    let start: string
    if (c.requested_start_mode === 'specific_date') start = strictIsoDate(c.requested_start_date)
    else if (c.requested_start_mode === 'earliest_possible') {
      start = strictIsoDate(c.requested_start_date ?? c.expected_start_at ?? c.starts_at)
      const siteId = c.customer_site_id ?? c.site_id
      if (!siteId || (c.site_id && c.site_id !== siteId)) return null
      const site = await db.from('customer_sites').select('move_in_date')
        .eq('company_id', companyId).eq('customer_id', customerId).eq('id', siteId).maybeSingle()
      if (site.error || !site.data) return null
      if (site.data.move_in_date) start = strictIsoDate(site.data.move_in_date)
      else if (source === 'signing') {
        const floor = strictIsoDate(c.calculated_earliest_start_date ?? start)
        start = calculateEarliestSwitchStartDate({ requestType: 'switch', requestedStartDate: floor > start ? floor : start }).effectiveStartDate
      }
    } else return null

    // Online signature establishes the distance agreement. Before signing the flag is still false.
    if (source === 'signing') return c.signed_at ? null : await getWebsiteEarlyStartOffer({ customerType: 'private', start })
    const last = switchWithdrawalDeadline(c, 'private')?.lastWithdrawalDay
    return c.is_distance_agreement && last && start <= last ? await approvedText() : null
  } catch { return null }
}

type Request = Scope & { reference: string; version: number } & (
  { source: 'website' | 'signing' } | { source: 'operator'; actorUserId: string; requestedOn: string }
)
export async function recordEarlyStartRequest(input: Request): Promise<boolean> {
  try {
    const reference = input.reference.trim()
    if (!reference || reference.length > 500 || !Number.isSafeInteger(input.version) || input.version < 1) return false
    if (input.source === 'operator' && (!input.actorUserId || strictIsoDate(input.requestedOn) > currentStockholmCalendarDate()
        || (await getEarlyStartOffer(input, 'operator'))?.version !== input.version)) return false
    // Online eligibility was checked at acceptance. A held application can complete much later.
    const { supabaseService } = await import('@/lib/supabase/service')
    const { data, error } = await supabaseService.rpc('gridex_record_early_start_v1', {
      p_company: input.companyId, p_customer: input.customerId, p_contract: input.contractId,
      p_source: input.source, p_version: input.version, p_reference: reference,
      p_actor: input.source === 'operator' ? input.actorUserId : null,
      p_requested_on: input.source === 'operator' ? input.requestedOn : null,
    })
    return !error && data === true
  } catch { return false }
}

export function hasWithdrawalInformation(key: unknown) {
  return typeof key === 'string' && (key === 'withdrawal' || customerLegalAcceptanceCategoryForModule(key) === 'withdrawal')
}
