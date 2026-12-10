// G2-AVTALSSLUT-INFO i utskicksjobbet (steg 13; SFS 2026:1281 12 kap. 11 §).
// Körs som ett steg i den befintliga cronen för kundoperationer
// (/api/internal/customer-operations/cron). Avtal vars slut ligger 60-90 dagar
// fram får e-postnotisen contract.end_information, och utskicket registreras i
// customer_legal_records (som gör listan idempotent). Ett fel för ett avtal
// stoppar inte övriga.
import { triggerEmailEvent } from '@/lib/email/emailEvents'
import { supabaseService } from '@/lib/supabase/service'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { contractEndNoticeWindow } from '@/lib/customer-legal/obligations'

type DueRow = { company_id: string; customer_id: string; contract_id: string; ends_on: string; email: string | null; customer_name: string | null }

export type ContractEndNoticeRun = { scanned: number; sent: number; withoutEmail: number; failed: number }

export async function runContractEndNotices(input: { today: string; limit: number }): Promise<ContractEndNoticeRun> {
  const { data, error } = await (supabaseService.rpc as unknown as (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>)(
    'gridex_list_due_contract_end_notices_v1', { p_today: input.today, p_limit: input.limit })
  if (error) throw error
  const rows = (data ?? []) as DueRow[]
  const result: ContractEndNoticeRun = { scanned: rows.length, sent: 0, withoutEmail: 0, failed: 0 }
  for (const row of rows) {
    try {
      const endsOn = String(row.ends_on).slice(0, 10)
      const window = contractEndNoticeWindow(endsOn)
      let channel = 'email'
      if (row.email) {
        await triggerEmailEvent({
          companyId: row.company_id, customerId: row.customer_id, eventKey: 'contract.end_information', to: row.email,
          variables: { customer_name: row.customer_name ?? '', contract_end_date: endsOn },
          idempotencyKey: `contract_end_information:${row.company_id}:${row.contract_id}:${endsOn}`,
          metadata: { contract_id: row.contract_id, legal_basis: 'SFS 2026:1281 12 kap. 11 §' },
        })
        result.sent += 1
      } else {
        // Ingen e-post: registreras för manuellt utskick per post.
        channel = 'manual_post_required'
        result.withoutEmail += 1
      }
      await recordCustomerLegalEvent({
        companyId: row.company_id, kind: 'contract_end_notice', customerId: row.customer_id, contractId: row.contract_id,
        occurredOn: input.today, dueBy: window.by, details: { contractEndsOn: endsOn, channel }, actorUserId: null,
      })
    } catch (failure) {
      result.failed += 1
      console.error('[contract-end-notices] notice failed', { contractId: row.contract_id, error: failure })
    }
  }
  return result
}
