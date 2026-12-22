// QB23: read functions for the admin page and, later, the customer card and portal (not built
// here): which contracts end or leave their binding soon, what happens then, and the state of
// every notice. Scoped to one company.
import { currentStockholmCalendarDate, addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { renewalNoticeLastDay } from './noticeDeadline'
import { listContractTermOverviewRows, type ContractTermOverviewNotice, type ContractTermOverviewRow } from './db'
import type { ContractNoticeKind, ContractNoticeStatus } from './types'

export const CONTRACT_NOTICE_KIND_LABELS: Record<ContractNoticeKind, string> = {
  binding_end_notice: 'Information inför bindningstidens slut (tidigast 90 dagar, senast två månader och minst 60 dagar före)',
  term_end_reminder: 'Påminnelse',
  renewal_confirmation: 'Besked om att avtalet fortsätter',
  fixed_term_end_notice: 'Information inför avtalets slut (60–90 dagar före)',
}

export const CONTRACT_NOTICE_STATUS_LABELS: Record<ContractNoticeStatus, string> = {
  scheduled: 'Planerad',
  sent: 'Skickad',
  held_unverified_sender: 'Väntar på verifierad avsändare',
  manual_post_required: 'Skicka per brev',
  manual_review_required: 'Behöver granskas',
  failed: 'Misslyckades, försöker igen',
  cancelled: 'Avbruten',
}

export type ContractTermState =
  | 'renews_tills_vidare'
  | 'fixed_term_ends'
  | 'terminated'

export type ContractRenewalOverview = ContractTermOverviewRow & {
  state: ContractTermState
  /** 90 days before the end to the last day: noticeDeadline.ts for a binding end, 60 days before a fixed term's last day. */
  noticeWindow: { from: string; by: string }
  /** The 11 § notice's state: sent (by whom it was recorded), due, overdue, not yet, or not needed. */
  noticeState: 'sent' | 'due' | 'overdue' | 'not_yet' | 'not_needed'
  noticeSentChannel: 'email' | 'post' | null
}

function noticeFor(row: ContractTermOverviewRow): ContractTermOverviewNotice | null {
  const kind: ContractNoticeKind = row.source === 'renewing' ? 'binding_end_notice' : 'fixed_term_end_notice'
  return row.notices.find((notice) => notice.kind === kind) ?? null
}

export function describeContractTerm(row: ContractTermOverviewRow, today: string): ContractRenewalOverview {
  const noticeWindow = { from: addCalendarDays(row.term_end_on, -90), by: row.source === 'renewing' ? renewalNoticeLastDay(row.term_end_on) : addCalendarDays(row.term_end_on, -60) }
  const state: ContractTermState = row.termination_notice_date ? 'terminated' : row.source === 'renewing' ? 'renews_tills_vidare' : 'fixed_term_ends'
  const notice = noticeFor(row)
  const recordChannel = row.end_notice_record?.channel
  const sentChannel = notice?.status === 'sent' ? notice.channel
    : row.source === 'fixed_term' && (recordChannel === 'email' || recordChannel === 'post') ? recordChannel : null
  const noticeState: ContractRenewalOverview['noticeState'] = state === 'terminated' ? 'not_needed'
    : sentChannel ? 'sent'
      : today < noticeWindow.from ? 'not_yet'
        : today <= noticeWindow.by ? 'due' : 'overdue'
  return { ...row, state, noticeWindow, noticeState, noticeSentChannel: sentChannel }
}

/** Contracts whose binding end or last day lies from 30 days ago to the horizon, soonest first. */
export async function listContractTermOverview(companyId: string, options: { today?: string; horizonDays?: number; limit?: number } = {}): Promise<ContractRenewalOverview[]> {
  const today = strictIsoDate(options.today ?? currentStockholmCalendarDate(), 'today')
  const rows = await listContractTermOverviewRows({
    companyId, today, horizonDays: options.horizonDays ?? 120, limit: options.limit ?? 200,
  })
  return rows.map((row) => describeContractTerm(row, today))
}

/** One contract's binding end or last day, what happens then, and its notices; null when it has neither. */
export async function loadContractRenewalOverview(companyId: string, contractId: string, today = currentStockholmCalendarDate()): Promise<ContractRenewalOverview | null> {
  const day = strictIsoDate(today, 'today')
  const rows = await listContractTermOverviewRows({ companyId, today: day, horizonDays: 400, limit: 1, contractId })
  const row = rows.find((candidate) => candidate.contract_id === contractId)
  return row ? describeContractTerm(row, day) : null
}
