// The price after a notice about changed terms: staff enter what the notice stated and approve it when the day has
// come (20261231996400). Every write is a SECURITY DEFINER function that only the service role can run; it checks the
// notice, the contract, the actor's pricing.write and what has already been invoiced.
import { supabaseService } from '@/lib/supabase/service'
import { ContractNoticeDbError } from './db'

export type TermsChangeAmounts = {
  fixed_price_ore_per_kwh: number | null
  monthly_fee_sek: number | null
  spot_markup_ore_per_kwh: number | null
}
export type TermsChangePriceRow = {
  company_id: string
  notice_id: string
  contract_id: string
  customer_id: string
  contract_number: string | null
  contract_name: string | null
  sent_on: string
  effective_on: string
  /** Why the price cannot be entered; a code with a text in lib/errors/databaseRefusals.ts. */
  problem: string | null
  current?: TermsChangeAmounts
  /** Which amounts the signed contract lets the company change on that day. */
  rights?: Record<keyof TermsChangeAmounts, boolean>
  planned: TermsChangeAmounts | null
  valid_from: string | null
  state: 'applied' | 'blocked' | 'price_missing' | 'waiting' | 'ready'
}

type RpcError = { code?: string; message?: string } | null
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const rpc = supabaseService.rpc as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError }>
  const { data, error } = await rpc.call(supabaseService, name, args)
  if (error) throw new ContractNoticeDbError(error)
  return data
}

function scoped(data: unknown, companyId: string, noticeId: string): Record<string, unknown> {
  const row = data as Record<string, unknown> | null
  if (row?.company_id !== companyId || row.notice_id !== noticeId) throw new Error('terms_change_price_scope_mismatch')
  return row
}

export async function listTermsChangePrices(companyId: string): Promise<TermsChangePriceRow[]> {
  const rows = await call('gridex_list_terms_change_prices_v1', { p_company_id: companyId })
  if (!Array.isArray(rows) || rows.some((row) => row?.company_id !== companyId)) throw new Error('terms_change_price_scope_mismatch')
  return rows as TermsChangePriceRow[]
}

export async function planTermsChangePrice(input: { companyId: string; actorUserId: string; noticeId: string; amounts: TermsChangeAmounts }): Promise<{ effectiveOn: string }> {
  const row = scoped(await call('gridex_plan_terms_change_price_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_notice_id: input.noticeId,
    p_fixed_price_ore_per_kwh: input.amounts.fixed_price_ore_per_kwh, p_monthly_fee_sek: input.amounts.monthly_fee_sek,
    p_spot_markup_ore_per_kwh: input.amounts.spot_markup_ore_per_kwh,
  }), input.companyId, input.noticeId)
  return { effectiveOn: String(row.effective_on) }
}

export async function applyTermsChangePrice(input: { companyId: string; actorUserId: string; noticeId: string }): Promise<{ validFrom: string }> {
  const row = scoped(await call('gridex_apply_terms_change_price_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_notice_id: input.noticeId,
  }), input.companyId, input.noticeId)
  return { validFrom: String(row.valid_from) }
}
