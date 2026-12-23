// QB23: the database calls of the renewal and end notices (migration 20261231790000). Every
// write goes through a SECURITY DEFINER function executable only by the service role; every
// direct table read is scoped to one company through tenantDb.
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { strictIsoDate } from '@/lib/time/stockholm'
import type {
  ContractNoticeKind,
  ContractNoticeRecord,
  ContractNoticeSourceWithHistory,
  ContractNoticeStatus,
  DueContractNotice,
} from './types'

type RpcError = { code?: string; message?: string } | null
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError }>

function rpc(name: string, args: Record<string, unknown>) {
  return (supabaseService.rpc as unknown as Rpc)(name, args)
}

/** A database error carrying its SQLSTATE and message (the RPCs raise stable message codes). */
export class ContractNoticeDbError extends Error {
  readonly code: string | null
  constructor(error: { code?: string; message?: string }) {
    super(error.message || 'contract_renewal_notice_db_failed')
    this.name = 'ContractNoticeDbError'
    this.code = error.code ?? null
  }
}

function fail(error: RpcError): never {
  throw new ContractNoticeDbError(error ?? {})
}

function array<T>(data: unknown, code: string): T[] {
  if (!Array.isArray(data)) throw new Error(code)
  return data as T[]
}

export async function listDueContractNotices(input: {
  today: string
  limit: number
  companyId?: string | null
  contractId?: string | null
  includeEarly?: boolean
}): Promise<DueContractNotice[]> {
  const { data, error } = await rpc('gridex_list_due_contract_renewal_notices_v1', {
    p_today: strictIsoDate(input.today, 'today'),
    p_limit: input.limit,
    p_company_id: input.companyId ?? null,
    p_contract_id: input.contractId ?? null,
    p_include_early: input.includeEarly === true,
  })
  if (error) fail(error)
  const rows = array<DueContractNotice>(data, 'contract_renewal_notice_invalid_due_list')
  // Defence in depth: a company-scoped call never returns another company's contract.
  if (input.companyId && rows.some((row) => row.company_id !== input.companyId)) throw new Error('contract_renewal_notice_scope_mismatch')
  return rows
}

export async function getContractNoticeSource(companyId: string, contractId: string): Promise<ContractNoticeSourceWithHistory | null> {
  const { data, error } = await rpc('gridex_get_contract_notice_source_v1', { p_company_id: companyId, p_contract_id: contractId })
  if (error) fail(error)
  if (data === null || data === undefined) return null
  const row = data as ContractNoticeSourceWithHistory
  if (row.company_id !== companyId || row.contract_id !== contractId) throw new Error('contract_renewal_notice_scope_mismatch')
  return row
}

export type ContractTermOverviewNotice = {
  id: string
  kind: ContractNoticeKind
  status: ContractNoticeStatus
  channel: 'email' | 'post' | null
  due_by: string
  sent_at: string | null
  held_reason: string | null
  operator_task_id: string | null
  communication_log_id: string | null
  reasons: string[] | null
  updated_at: string
}

export type ContractTermOverviewRow = {
  company_id: string
  customer_id: string
  contract_id: string
  source: 'renewing' | 'fixed_term'
  term_end_on: string
  contract_name: string | null
  contract_number: string | null
  customer_contract_reference: string | null
  contract_type: string | null
  binding_months: number | null
  auto_renew_term_months: number | null
  notice_days: number | null
  notice_months: number | null
  termination_notice_date: string | null
  status: string
  auto_renew_enabled: boolean
  break_fee_sek: number | string | null
  customer_name: string | null
  customer_type: string | null
  notices: ContractTermOverviewNotice[]
  end_notice_record: { occurred_on: string; due_by: string | null; channel: string | null; notice_reference: string | null } | null
}

export async function listContractTermOverviewRows(input: {
  companyId: string
  today: string
  horizonDays: number
  limit: number
  contractId?: string | null
}): Promise<ContractTermOverviewRow[]> {
  const { data, error } = await rpc('gridex_list_contract_term_overview_v1', {
    p_company_id: input.companyId,
    p_today: strictIsoDate(input.today, 'today'),
    p_horizon_days: input.horizonDays,
    p_limit: input.limit,
    p_contract_id: input.contractId ?? null,
  })
  if (error) fail(error)
  const rows = array<ContractTermOverviewRow>(data, 'contract_renewal_notice_invalid_overview')
  if (rows.some((row) => row.company_id !== input.companyId)) throw new Error('contract_renewal_notice_scope_mismatch')
  return rows
}

export type RecordedContractNotice = ContractNoticeRecord & {
  company_id: string
  contract_id: string
  term_end_on: string
  held_reason: string | null
  unchanged: boolean
}

export async function recordContractNotice(input: {
  companyId: string
  customerId: string
  contractId: string
  kind: ContractNoticeKind
  termEndOn: string
  dueBy: string
  status: ContractNoticeStatus
  channel?: 'email' | 'post' | null
  communicationLogId?: string | null
  operatorTaskId?: string | null
  heldReason?: string | null
  details?: Record<string, unknown>
  actorUserId?: string | null
}): Promise<RecordedContractNotice> {
  const { data, error } = await rpc('gridex_record_contract_renewal_notice_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_contract_id: input.contractId,
    p_kind: input.kind,
    p_term_end_on: input.termEndOn,
    p_due_by: input.dueBy,
    p_status: input.status,
    p_channel: input.channel ?? null,
    p_communication_log_id: input.communicationLogId ?? null,
    p_operator_task_id: input.operatorTaskId ?? null,
    p_held_reason: input.heldReason ?? null,
    p_details: input.details ?? {},
    p_actor_user_id: input.actorUserId ?? null,
  })
  if (error) fail(error)
  const row = data as RecordedContractNotice | null
  if (!row || row.company_id !== input.companyId || row.contract_id !== input.contractId) throw new Error('contract_renewal_notice_scope_mismatch')
  return row
}

export async function cancelStaleContractNotices(today: string, limit: number): Promise<number> {
  const { data, error } = await rpc('gridex_cancel_stale_contract_renewal_notices_v1', { p_today: strictIsoDate(today, 'today'), p_limit: limit })
  if (error) fail(error)
  return typeof data === 'number' ? data : Number(data ?? 0)
}

export type PendingEndNoticeReceipt = {
  id: string
  company_id: string
  customer_id: string
  contract_id: string
  kind: 'fixed_term_end_notice'
  term_end_on: string
  due_by: string
  channel: 'email' | 'post'
  communication_log_id: string | null
  operator_task_id: string | null
  sent_at: string
  sent_by: string | null
}

export async function listPendingEndNoticeReceipts(limit: number): Promise<PendingEndNoticeReceipt[]> {
  const { data, error } = await rpc('gridex_list_pending_contract_end_notice_receipts_v1', { p_limit: limit })
  if (error) fail(error)
  return array<PendingEndNoticeReceipt>(data, 'contract_renewal_notice_invalid_receipts')
}

export type ContractRenewalSettings = {
  reminderEnabled: boolean
  reminderDaysBeforeEnd: number
  noticeLeadDays: number
  followOnProductName: string | null
  followOnPriceReference: string | null
  followOnDescription: string | null
  followOnNoticeMonths: number | null
  updatedAt: string | null
}

/** The defaults of migration 20261231790000 when the company has saved nothing. */
export const DEFAULT_CONTRACT_RENEWAL_SETTINGS: ContractRenewalSettings = {
  reminderEnabled: true,
  reminderDaysBeforeEnd: 30,
  noticeLeadDays: 75,
  followOnProductName: null,
  followOnPriceReference: null,
  followOnDescription: null,
  followOnNoticeMonths: null,
  updatedAt: null,
}

type SettingsRow = {
  reminder_enabled: boolean
  reminder_days_before_end: number
  notice_lead_days: number
  follow_on_product_name: string | null
  follow_on_price_reference: string | null
  follow_on_description: string | null
  follow_on_notice_months: number | null
  updated_at: string | null
}
type MaybeSingle<T> = { maybeSingle(): PromiseLike<{ data: T | null; error: RpcError }> }

export async function readContractRenewalSettings(companyId: string): Promise<ContractRenewalSettings> {
  const query = tenantDb(companyId).from('company_contract_renewal_settings').select(
    'reminder_enabled,reminder_days_before_end,notice_lead_days,follow_on_product_name,follow_on_price_reference,follow_on_description,follow_on_notice_months,updated_at',
  ) as MaybeSingle<SettingsRow>
  const { data, error } = await query.maybeSingle()
  if (error) fail(error)
  if (!data) return DEFAULT_CONTRACT_RENEWAL_SETTINGS
  return {
    reminderEnabled: data.reminder_enabled,
    reminderDaysBeforeEnd: data.reminder_days_before_end,
    noticeLeadDays: data.notice_lead_days,
    followOnProductName: data.follow_on_product_name,
    followOnPriceReference: data.follow_on_price_reference,
    followOnDescription: data.follow_on_description,
    followOnNoticeMonths: data.follow_on_notice_months,
    updatedAt: data.updated_at,
  }
}

export async function updateContractRenewalSettings(input: {
  companyId: string
  actorUserId: string
  reminderEnabled: boolean
  reminderDaysBeforeEnd: number
  noticeLeadDays: number
  followOnProductName: string | null
  followOnPriceReference: string | null
  followOnDescription: string | null
  followOnNoticeMonths: number | null
}): Promise<void> {
  const { error } = await rpc('gridex_update_contract_renewal_settings_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_reminder_enabled: input.reminderEnabled,
    p_reminder_days_before_end: input.reminderDaysBeforeEnd,
    p_notice_lead_days: input.noticeLeadDays,
    p_follow_on_product_name: input.followOnProductName,
    p_follow_on_price_reference: input.followOnPriceReference,
    p_follow_on_description: input.followOnDescription,
    p_follow_on_notice_months: input.followOnNoticeMonths,
  })
  if (error) fail(error)
}

type MembershipRow = { membership_role: string | null; status: string | null; is_active: boolean | null; disabled_at: string | null; removed_at: string | null; suspended_at: string | null }

/**
 * Whether the user is an active owner of the company, with the same rule as
 * gridex_update_contract_renewal_settings_v1. For showing the settings form; the database
 * decides on every write.
 */
export async function isContractRenewalSettingsOwner(companyId: string, userId: string): Promise<boolean> {
  const query = tenantDb(companyId).from('company_memberships')
    .select('membership_role,status,is_active,disabled_at,removed_at,suspended_at') as {
      eq(column: 'user_id', value: string): PromiseLike<{ data: MembershipRow[] | null; error: RpcError }>
    }
  const { data, error } = await query.eq('user_id', userId)
  if (error) fail(error)
  return (data ?? []).some((row) => row.membership_role === 'owner' && row.status === 'active' && row.is_active === true &&
    row.disabled_at == null && row.removed_at == null && row.suspended_at == null)
}
