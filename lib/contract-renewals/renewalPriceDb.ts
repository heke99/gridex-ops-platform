// QB23 renewal pricing: the database calls of migration 20261222820000. Every write goes through
// a SECURITY DEFINER function executable only by the service role; every returned row is
// checked against the company and contract it was asked for.
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { strictIsoDate } from '@/lib/time/stockholm'
import { ContractNoticeDbError } from './db'
import type { RenewalPriceChoice, RenewalPriceDecision, RenewalPriceWorkRow } from './renewalPrice'

type RpcError = { code?: string; message?: string } | null
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError }>

function rpc(name: string, args: Record<string, unknown>) {
  return (supabaseService.rpc as unknown as Rpc)(name, args)
}

function fail(error: RpcError): never {
  throw new ContractNoticeDbError(error ?? {})
}

function decisionFor(data: unknown, companyId: string, contractId: string): RenewalPriceDecision {
  const row = data as RenewalPriceDecision | null
  if (!row || row.company_id !== companyId || row.contract_id !== contractId) throw new Error('contract_renewal_price_scope_mismatch')
  return row
}

export async function listRenewalPriceWork(input: { today: string; limit: number; companyId?: string | null; includeSettled?: boolean }): Promise<RenewalPriceWorkRow[]> {
  const { data, error } = await rpc('gridex_list_contract_renewal_price_work_v1', {
    p_today: strictIsoDate(input.today, 'today'),
    p_limit: input.limit,
    p_company_id: input.companyId ?? null,
    p_include_settled: input.includeSettled === true,
  })
  if (error) fail(error)
  if (!Array.isArray(data)) throw new Error('contract_renewal_price_invalid_work_list')
  const rows = data as RenewalPriceWorkRow[]
  if (input.companyId && rows.some((row) => row.company_id !== input.companyId)) throw new Error('contract_renewal_price_scope_mismatch')
  return rows
}

export async function getRenewalPriceDecision(companyId: string, contractId: string): Promise<RenewalPriceDecision | null> {
  const { data, error } = await rpc('gridex_get_contract_renewal_price_decision_v1', { p_company_id: companyId, p_contract_id: contractId })
  if (error) fail(error)
  if (data === null || data === undefined) return null
  return decisionFor(data, companyId, contractId)
}

/**
 * Billing: whether the customer was told, at least 60 days before the binding end, exactly the
 * price of this renewal price version. Any missing or mismatching answer is "no" (the period is held).
 */
export async function renewalPriceNoticeStated(companyId: string, contractId: string, snapshotId: string): Promise<boolean> {
  const { data, error } = await rpc('gridex_check_contract_renewal_price_notice_v1', { p_company_id: companyId, p_snapshot_id: snapshotId })
  if (error) fail(error)
  const row = data as { company_id?: unknown; contract_id?: unknown; snapshot_id?: unknown; notice_stated?: unknown } | null
  return row?.company_id === companyId && row.contract_id === contractId && row.snapshot_id === snapshotId && row.notice_stated === true
}

export async function openRenewalPriceDecision(input: {
  companyId: string; contractId: string; today: string; reminderTaskId: string | null; communicationLogId: string | null
}): Promise<RenewalPriceDecision & { created: boolean }> {
  const { data, error } = await rpc('gridex_open_contract_renewal_price_decision_v1', {
    p_company_id: input.companyId,
    p_contract_id: input.contractId,
    p_today: strictIsoDate(input.today, 'today'),
    p_reminder_task_id: input.reminderTaskId,
    p_communication_log_id: input.communicationLogId,
  })
  if (error) fail(error)
  return decisionFor(data, input.companyId, input.contractId) as RenewalPriceDecision & { created: boolean }
}

export async function chooseRenewalPrice(input: {
  companyId: string
  actorUserId: string
  contractId: string
  effectiveOn: string
  choice: RenewalPriceChoice
  fixedPriceOrePerKwh: number | null
  monthlyFeeSek: number | null
  priceOptionId: string | null
  today: string
}): Promise<RenewalPriceDecision> {
  const { data, error } = await rpc('gridex_choose_contract_renewal_price_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_contract_id: input.contractId,
    p_effective_on: strictIsoDate(input.effectiveOn, 'effectiveOn'),
    p_choice: input.choice,
    p_fixed_price_ore_per_kwh: input.fixedPriceOrePerKwh,
    p_monthly_fee_sek: input.monthlyFeeSek,
    p_price_option_id: input.priceOptionId,
    p_today: strictIsoDate(input.today, 'today'),
  })
  if (error) fail(error)
  return decisionFor(data, input.companyId, input.contractId)
}

export async function lockRenewalPrice(input: {
  companyId: string; contractId: string; effectiveOn: string; today: string; blockingTaskId: string | null; actorUserId?: string | null
}): Promise<RenewalPriceDecision & { unchanged: boolean }> {
  const { data, error } = await rpc('gridex_lock_contract_renewal_price_v1', {
    p_company_id: input.companyId,
    p_contract_id: input.contractId,
    p_effective_on: strictIsoDate(input.effectiveOn, 'effectiveOn'),
    p_today: strictIsoDate(input.today, 'today'),
    p_blocking_task_id: input.blockingTaskId,
    p_actor_user_id: input.actorUserId ?? null,
  })
  if (error) fail(error)
  return decisionFor(data, input.companyId, input.contractId) as RenewalPriceDecision & { unchanged: boolean }
}

export async function cancelStaleRenewalPriceDecisions(today: string, limit: number): Promise<number> {
  const { data, error } = await rpc('gridex_cancel_stale_contract_renewal_price_decisions_v1', { p_today: strictIsoDate(today, 'today'), p_limit: limit })
  if (error) fail(error)
  return typeof data === 'number' ? data : Number(data ?? 0)
}

export async function updateRenewalPriceSettings(input: {
  companyId: string; actorUserId: string; priceOptionId: string | null; choiceLeadDays: number
}): Promise<void> {
  const { error } = await rpc('gridex_update_contract_renewal_price_settings_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_price_option_id: input.priceOptionId,
    p_choice_lead_days: input.choiceLeadDays,
  })
  if (error) fail(error)
}

export type RenewalPriceSettings = { priceOptionId: string | null; choiceLeadDays: number }

type SettingsRow = { renewal_price_option_id: string | null; renewal_choice_lead_days: number | null }
type MaybeSingle<T> = { maybeSingle(): PromiseLike<{ data: T | null; error: RpcError }> }

export async function readRenewalPriceSettings(companyId: string): Promise<RenewalPriceSettings> {
  const query = tenantDb(companyId).from('company_contract_renewal_settings')
    .select('renewal_price_option_id,renewal_choice_lead_days') as MaybeSingle<SettingsRow>
  const { data, error } = await query.maybeSingle()
  if (error) fail(error)
  return { priceOptionId: data?.renewal_price_option_id ?? null, choiceLeadDays: data?.renewal_choice_lead_days ?? 30 }
}

export type FixedPriceProduct = { id: string; name: string; optionReference: string; isDefault: boolean }
type OptionRow = { id: string; customer_name: string; option_reference: string; is_default: boolean | null; contract_publication_version_id: string | null }
type OptionQuery = { eq(column: string, value: string): OptionQuery } & PromiseLike<{ data: OptionRow[] | null; error: RpcError }>

/** The company's active, published fixed-price products (the area prices are read by the database). */
export async function listFixedPriceProducts(companyId: string): Promise<FixedPriceProduct[]> {
  const query = tenantDb(companyId).from('contract_price_options')
    .select('id,customer_name,option_reference,is_default,contract_publication_version_id') as unknown as OptionQuery
  const { data, error } = await query.eq('contract_type', 'fixed').eq('status', 'active')
  if (error) fail(error)
  return (data ?? []).filter((row) => row.contract_publication_version_id)
    .map((row) => ({ id: row.id, name: row.customer_name, optionReference: row.option_reference, isDefault: row.is_default === true }))
    .sort((a, b) => a.name.localeCompare(b.name, 'sv'))
}
