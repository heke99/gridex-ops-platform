// A01 / G2-AVTALSSLUT-INFO. The due-list RPC proves neither the agreed delivery
// channel nor the follow-on terms. Route to the operator before any dispatch.
import type { CustomerOperationTaskStatus } from '@/lib/operations/types'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { contractEndNoticeBasis, recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { contractEndNoticeStatus, contractEndNoticeWindow } from '@/lib/customer-legal/obligations'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { stockholmDayEndUtc, strictIsoDate } from '@/lib/time/stockholm'

type DueRow = { company_id: string; customer_id: string; contract_id: string; ends_on: string; email: string | null }
type Task = {
  customer_id: string
  task_type: string
  status: CustomerOperationTaskStatus
  metadata: { contract_id: string; contract_ends_on: string }
}
type TaskLookup = {
  eq(column: 'id', id: string): { maybeSingle(): PromiseLike<{ data: Task | null; error: unknown }> }
}

export type ContractEndNoticeRun = { scanned: number; sent: number; manual: number; withoutEmail: number; failed: number }

// Custom UUIDv8 key for the existing task PK. A crash between task creation
// and recording the handoff must not duplicate letters or reset operator work.
function taskId(row: DueRow) {
  const digest = createHash('sha256').update(JSON.stringify([
    'contract_end_notice_manual', row.company_id, row.customer_id, row.contract_id, row.ends_on,
  ])).digest()
  digest[6] = (digest[6] & 15) | 128
  digest[8] = (digest[8] & 63) | 128
  const hex = digest.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

async function ensureReview(row: DueRow, by: string, today: string) {
  const id = taskId(row)
  const tasks = tenantDb(row.company_id).from('customer_operation_tasks')
  const type = 'contract_end_notice_manual'
  const { error } = await (tasks.insert({
    id, customer_id: row.customer_id, task_type: type, status: 'open' satisfies CustomerOperationTaskStatus,
    title: 'Kontrollera och skicka separat information inför avtalsslut',
    description: [
      `Avtalsslut ${row.ends_on}. Kontrollera elhandelsbolagets roll (DDQ), att avtalet är tidsbestämt och om undantaget för fastkraft gäller.`,
      `Vid informationskrav, lämna skriftligt besked senast ${by} utan marknadsföring om slutdatum, avtalsform, bindningstid, uppsägningstid och pris efter avtalets slut.`,
      'Informera om fortsatt kundrelation om inte en annan leverantör tar över.',
      'Styrk mottagare och avtalat sändsätt. Använd post om inget sändsätt avtalats. Kontrollera tidigare utskick och dokumentera utfallet.',
    ].join(' '),
    due_at: stockholmDayEndUtc(by).toISOString(),
    metadata: { contract_id: row.contract_id, contract_ends_on: row.ends_on, rule: 'A01', legal_basis: contractEndNoticeBasis(today), dispatch_verified: false },
  }) as PromiseLike<{ error: { code?: string } | null }>)
  if (error) {
    if (error.code !== '23505') throw error
    const lookup = tasks.select('customer_id,task_type,status,metadata') as TaskLookup
    const existing = await lookup.eq('id', id).maybeSingle()
    const task = existing.data
    if (existing.error || !task || task.customer_id !== row.customer_id || task.task_type !== type ||
      task.metadata?.contract_id !== row.contract_id || task.metadata.contract_ends_on !== row.ends_on ||
      !['open', 'in_progress', 'blocked', 'done'].includes(task.status)) throw new Error('contract_end_notice_task_conflict')
  }
  return id
}

export async function runContractEndNotices(input: { today: string; limit: number }): Promise<ContractEndNoticeRun> {
  const today = strictIsoDate(input.today, 'today')
  const { data, error } = await (supabaseService.rpc as unknown as (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>)(
    'gridex_list_due_contract_end_notices_v1', { p_today: today, p_limit: input.limit })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('contract_end_notice_invalid_result')
  const rows = data as DueRow[]
  const result = { scanned: rows.length, sent: 0, manual: 0, withoutEmail: 0, failed: 0 }
  for (const row of rows) {
    try {
      if (![row?.company_id, row?.customer_id, row?.contract_id].every(id => typeof id === 'string' && id && id.trim() === id) ||
        strictIsoDate(row.ends_on) !== row.ends_on || contractEndNoticeStatus(row.ends_on, today, null) !== 'due') throw new Error('contract_end_notice_candidate_invalid')
      const { by } = contractEndNoticeWindow(row.ends_on)
      const noticeReference = await ensureReview(row, by, today)
      // The due-list excludes recorded handoffs. This is a task reference,
      // never proof of delivery. The task remains open for the operator.
      await recordCustomerLegalEvent({
        companyId: row.company_id, kind: 'contract_end_notice', customerId: row.customer_id, contractId: row.contract_id,
        occurredOn: today, dueBy: by, details: { contractEndsOn: row.ends_on, channel: 'manual_review_required', noticeReference }, actorUserId: null,
      })
      result.manual += 1
      if (typeof row.email !== 'string' || !row.email.trim()) result.withoutEmail += 1
    } catch {
      result.failed += 1
      console.error('[contract-end-notices] review handoff failed', { companyId: row?.company_id, contractId: row?.contract_id })
    }
  }
  return result
}
