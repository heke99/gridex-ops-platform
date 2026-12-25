import 'server-only'
import { hasPermissionRequirement } from '@/lib/admin/accessModel'
import type { GuardResult } from '@/lib/admin/guards'
import { isEvidenceRecord, isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { CustomerOperationTimelineRow } from './customerOperationTimeline'
import { withProtectedCustomerMask } from './protectedCustomerMask'
import { protectedCustomerAccess, protectedCustomerIds } from './protectedIdentity'

type Row = CustomerOperationTimelineRow
export type ContractOriginalEventLink = { href: string; instruction: string }
type Reader = Pick<GuardResult, 'companyId' | 'userId' | 'permissions'>

function issue(row: Row) {
  if (row.source !== 'customer_operations' || row.status !== 'needs_review' || !row.actionRequired) return null
  const result = row.eventCode === 'supplier_switch.blocked' ? row.payload
    : row.eventCode === 'operation.needs_review' && row.payload.job_type === 'start_supplier_switch'
      ? row.payload.result : null
  if (!isEvidenceRecord(result) || !isEvidenceUuid(result.contract_id)) return null
  if (result.reason_code === 'customer_masterdata_source_held') {
    return { contractId: result.contract_id, metering: false, instruction: 'Kontrollera kunduppgifterna i det signerade avtalet.' }
  }
  if (result.reason_code === 'prodat_new_agreement_requested_method_held') {
    return { contractId: result.contract_id, metering: true, instruction: 'Kontrollera kundens begärda mätmetod i det signerade avtalet.' }
  }
  return null
}

export function isContractOriginalEvent(row: Row) {
  return Boolean(issue(row))
}

// Keep the handler's document access local to the check. It does not lift
// customer masking on the rest of the events page.
const documentAccess = withProtectedCustomerMask(protectedCustomerAccess)

async function activeMember(companyId: string, userId: string) {
  const { data, error } = await tenantSelect(companyId, 'company_memberships',
    'accepted_at,company:companies!company_memberships_company_id_fkey(status)')
    .eq('user_id', userId).eq('status', 'active').eq('is_active', true).maybeSingle()
  return !error && isEvidenceRecord(data) && Boolean(data.accepted_at)
    && isEvidenceRecord(data.company) && data.company.status === 'active'
}

/** Only a structured worker result can identify an original. Never copy a URL
 * or text from a timeline entry. The destination checks the reader again. */
export async function contractOriginalEventLinks(reader: Reader, rows: Row[]) {
  const links = new Map<Row, ContractOriginalEventLink>()
  const { companyId, userId, permissions } = reader
  if (!companyId || !userId || !hasPermissionRequirement(permissions, {
    allOf: ['communication.read', 'customers.read', 'contracts.read'],
  })) return links

  const candidates = rows.flatMap(row => {
    if (row.companyId !== companyId || !isEvidenceUuid(row.customerId)) return []
    const item = issue(row)
    if (!item || (item.metering && !permissions.includes('metering.read'))) return []
    return [{ row, ...item }]
  })
  if (!candidates.length) return links

  try {
    if (!await activeMember(companyId, userId)) return links
    const ids = [...new Set(candidates.map(item => item.contractId))]
    const { data, error } = await tenantSelect(companyId, 'customer_contracts', 'id,company_id,customer_id')
      .in('id', ids)
    if (error || !Array.isArray(data)) return links
    const owners = new Map<string, string>()
    for (const contract of data) {
      if (isEvidenceRecord(contract) && contract.company_id === companyId
        && isEvidenceUuid(contract.id) && isEvidenceUuid(contract.customer_id)) {
        owners.set(contract.id, contract.customer_id)
      }
    }
    const bound = candidates.filter(item => owners.get(item.contractId) === item.row.customerId)
    if (!bound.length) return links

    // One check per protected customer on the page, including both events from
    // the same job. A failed document access audit never grants a link.
    const protectedIds = await protectedCustomerIds(companyId)
    const allowed = new Set<string>()
    const customers = new Set(bound.map(item => item.row.customerId))
    for (const customerId of customers) {
      if (!protectedIds.has(customerId) || await documentAccess({
        companyId, customerId, actorUserId: userId, subject: 'document',
      }) === 'allowed') allowed.add(customerId)
    }
    for (const { row, contractId, instruction } of bound) {
      if (allowed.has(row.customerId)) {
        links.set(row, { href: `/admin/ediel/contract-originals?contractId=${contractId}`, instruction })
      }
    }
  } catch {
    // Timeline and customer links remain usable if an optional lookup fails.
    return new Map<Row, ContractOriginalEventLink>()
  }
  return links
}
