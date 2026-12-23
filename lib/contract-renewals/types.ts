// QB23 (owner request 2026-12-20): contract renewal and end notices. Shared types for the
// rows of migration 20261231790000 (gridex_list_due_contract_renewal_notices_v1,
// gridex_get_contract_notice_source_v1, gridex_list_contract_term_overview_v1).

export type ContractNoticeKind = 'binding_end_notice' | 'term_end_reminder' | 'renewal_confirmation' | 'fixed_term_end_notice'

export type ContractNoticeStatus =
  | 'scheduled'
  | 'sent'
  | 'held_unverified_sender'
  | 'manual_post_required'
  | 'manual_review_required'
  | 'failed'
  | 'cancelled'

export const CONTRACT_NOTICE_KINDS: readonly ContractNoticeKind[] = ['binding_end_notice', 'term_end_reminder', 'renewal_confirmation', 'fixed_term_end_notice']

/** The kinds the runner sends for a renewing contract; the fixed-term notice is sent only by staff. */
export const RENEWING_NOTICE_KINDS: readonly ContractNoticeKind[] = ['binding_end_notice', 'term_end_reminder', 'renewal_confirmation']

export function isContractNoticeKind(value: unknown): value is ContractNoticeKind {
  return typeof value === 'string' && (CONTRACT_NOTICE_KINDS as readonly string[]).includes(value)
}

type Numeric = number | string | null

/** One contract's facts as the database returns them (dates are Swedish calendar days, YYYY-MM-DD). */
export type ContractNoticeSource = {
  company_id: string
  customer_id: string
  contract_id: string
  source: 'renewing' | 'fixed_term'
  term_end_on: string
  customer_type: string | null
  customer_name: string | null
  customer_email: string | null
  customer_invoice_email: string | null
  contract_invoice_email: string | null
  contract_name: string | null
  contract_number: string | null
  customer_contract_reference: string | null
  contract_type: string | null
  binding_months: number | null
  auto_renew_term_months: number | null
  notice_days: number | null
  notice_months: number | null
  break_fee_sek: Numeric
  fixed_price_ore_per_kwh: Numeric
  spot_markup_ore_per_kwh: Numeric
  markup_ore_per_kwh: Numeric
  monthly_fee_sek: Numeric
  vat_rate: Numeric
  /** The delivery start: the actual day when known (supply_started), else the agreed one. */
  supply_start_on: string | null
  supply_started: boolean
  contract_price_snapshot: Record<string, unknown> | null
  price_snapshot_id: string | null
  price_snapshot_pricing_model: string | null
  price_snapshot_invoice_delivery_method: string | null
  price_snapshot_json: Record<string, unknown> | null
  reminder_days: number
  lead_days: number
  follow_on_product_name: string | null
  follow_on_price_reference: string | null
  follow_on_description: string | null
  follow_on_notice_months: number | null
}

/** A due notice of the runner's list: the contract's facts plus the kind and its window. */
export type DueContractNotice = ContractNoticeSource & {
  kind: ContractNoticeKind
  window_from: string
  due_by: string
  scheduled_on: string
  notice_id: string | null
  notice_status: ContractNoticeStatus | null
  operator_task_id: string | null
  /** How many notices were due in all when the list was read. */
  due_total?: number
}

export type ContractNoticeRecord = {
  id: string
  kind: ContractNoticeKind
  status: ContractNoticeStatus
  channel: 'email' | 'post' | null
  due_by: string
  sent_at: string | null
  operator_task_id: string | null
  communication_log_id: string | null
  details?: Record<string, unknown> | null
}

export type ContractEndNoticeLegalRecord = {
  id: string
  occurred_on: string
  due_by: string | null
  channel: string | null
  contract_ends_on: string | null
  notice_reference: string | null
  closed_at: string | null
}

/** gridex_get_contract_notice_source_v1: one contract with its notices and 11 § records. */
export type ContractNoticeSourceWithHistory = ContractNoticeSource & {
  status: string
  auto_renew_enabled: boolean
  termination_notice_date: string | null
  notices: ContractNoticeRecord[]
  end_notice_records: ContractEndNoticeLegalRecord[]
}

/** The company's customer-service contact as the notices print it. */
export type NoticeCompanyContact = {
  companyName: string
  email: string | null
  phone: string | null
  url: string | null
  portalUrl: string | null
}
