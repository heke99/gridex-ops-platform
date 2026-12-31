import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { InvalidReadModelResponseError, readResult } from '@/lib/read-models/readResult'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import { isUuid } from '@/lib/validation/uuid'
import { PORTAL_WITHDRAWAL_TASK, type TaskTarget } from './taskGuide'
import type { CustomerOperationTaskRow } from './types'

type Scope = { companyId: string | null; isPlatformAdmin: boolean; permissions: string[] }
type Evidence = { receivedAt: string | null; lastDay: string; destination: TaskTarget }
export type PortalWithdrawals = ReadonlyMap<CustomerOperationTaskRow, Evidence>

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.trim() === id && isUuid(id)
}

// Use the signed-in client and the exact task objects from this page only.
// A backfilled task's creation date is not the time the customer contacted us.
export async function readPortalWithdrawals(
  db: SupabaseClient, tasks: CustomerOperationTaskRow[], scope: Scope,
): Promise<PortalWithdrawals> {
  const result = new Map<CustomerOperationTaskRow, Evidence>()
  if (!scope.isPlatformAdmin && (!scope.companyId ||
    !hasPermissionRequirement(scope.permissions, getAdminPageRequirement('customer.cases')))) return result

  const byCompany = new Map<string, CustomerOperationTaskRow[]>()
  for (const task of tasks) {
    const { company_id: company, metadata: ref } = task
    if (task.task_type !== PORTAL_WITHDRAWAL_TASK || !validId(company) || !validId(task.customer_id)
      || (scope.companyId && company !== scope.companyId) || !validId(ref?.customerCaseId)
      || !validId(ref.legalRecordId) || !validId(ref.contractId) || ref.scopeId !== ref.contractId
      || ref.scopeType !== 'contract' || ref.receivedChannel !== 'portal'
      || typeof ref.receiptReference !== 'string' || !/^ANGER-[0-9A-F]{8}$/.test(ref.receiptReference)) continue
    const group = byCompany.get(company) ?? []
    group.push(task)
    byCompany.set(company, group)
  }

  const batches = []
  for (const [company, group] of byCompany) {
    for (let i = 0; i < group.length; i += 40) batches.push({ company, batch: group.slice(i, i + 40) })
  }
  await mapWithConcurrency(batches, 4, async ({ company, batch }) => {
    const read = await readResult(async () => {
      const { data, error } = await db.from('customer_cases')
        .select('id,company_id,customer_id,customer_contract_id,case_type,source,withdrawal_requested_at,withdrawal_deadline_at,legal_record_id:metadata->>legalRecordId,receipt:metadata->>receiptReference')
        .eq('company_id', company)
        .eq('case_type', 'withdrawal')
        .eq('source', 'customer_portal_withdrawal_v1')
        .in('customer_id', batch.map(task => task.customer_id))
        .in('id', batch.map(task => task.metadata.customerCaseId))
      if (error) throw error
      if (!Array.isArray(data)) throw new InvalidReadModelResponseError()
      return data
    }, { definitionVersion: 'customer_portal_withdrawal_v1', errorCode: 'PORTAL_WITHDRAWAL_CASE_UNAVAILABLE' })
    if (read.kind === 'unavailable') return

    for (const task of batch) {
      const ref = task.metadata
      const matches = read.data.filter(row => row?.id === ref.customerCaseId)
      const row = matches[0]
      if (matches.length !== 1 || row.company_id !== company || row.customer_id !== task.customer_id
        || row.case_type !== 'withdrawal' || row.source !== 'customer_portal_withdrawal_v1'
        || row.customer_contract_id !== ref.contractId || row.legal_record_id !== ref.legalRecordId
        || row.receipt !== ref.receiptReference) continue

      const card = '/admin/customers/' + task.customer_id
      const received = row.withdrawal_requested_at
      result.set(task, {
        receivedAt: typeof received === 'string' && Number.isFinite(Date.parse(received)) ? received : null,
        lastDay: withdrawalLastDayForDisplay(row.withdrawal_deadline_at),
        destination: scope.isPlatformAdmin || scope.permissions.includes('contracts.read')
          ? { href: card + '?tab=contracts#contract-' + row.customer_contract_id, label: 'Öppna kundens avtal' }
          : { href: card, label: 'Öppna kundkort' },
      })
    }
  })
  return result
}
