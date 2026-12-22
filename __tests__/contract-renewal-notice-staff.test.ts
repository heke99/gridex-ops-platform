// QB23: staff actions on renewal and end notices. A fixed-term contract's prepared 11 § notice
// is sent in one click from main's contract_end_notice_manual task; it writes the legal record
// linked to the task and is never sent twice for the same contract and end date.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))


vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/email/withdrawalLateNotice', () => ({ readCustomerServiceContact: vi.fn() }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: vi.fn() }))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: vi.fn() }))

import {
  ContractNoticeStaffError,
  registerContractNoticeSentByPost,
  sendContractNoticeNow,
  sendFixedTermEndNoticeFromTask,
  type ContractNoticeStaffDeps,
  type StaffTaskRow,
} from '@/lib/contract-renewals/staff'
import { CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE, CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/contractRenewalEmails'
import type { ContractNoticeSourceWithHistory, DueContractNotice } from '@/lib/contract-renewals/types'
import { CONTACT, FOLLOW_ON, dueRow, noticeAgreement, noticeRow } from './helpers/contractRenewalFixtures'

const COMPANY = noticeRow().company_id
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000000b1'
const TASK = '00000000-0000-4000-8000-00000000f001'
const USER = '00000000-0000-4000-8000-00000000e001'
const ENDS = '2027-03-01'

function fixedSource(extra: Partial<ContractNoticeSourceWithHistory> = {}): ContractNoticeSourceWithHistory {
  return {
    ...noticeRow({ source: 'fixed_term', term_end_on: ENDS, ...FOLLOW_ON }),
    status: 'active', auto_renew_enabled: false, termination_notice_date: null, notices: [],
    end_notice_records: [{ id: 'rec-handoff', occurred_on: '2026-12-01', due_by: '2026-12-31', channel: 'manual_review_required', contract_ends_on: ENDS, notice_reference: TASK, closed_at: null }],
    ...extra,
  }
}

function mainTask(extra: Partial<StaffTaskRow> = {}): StaffTaskRow {
  return { id: TASK, customer_id: noticeRow().customer_id, task_type: 'contract_end_notice_manual', status: 'open',
    metadata: { contract_id: noticeRow().contract_id, contract_ends_on: ENDS, rule: 'A01' }, ...extra }
}

function deps(options: { source?: ContractNoticeSourceWithHistory | null; task?: StaffTaskRow | null; due?: DueContractNotice[]; verified?: boolean } = {}) {
  const recorded: Array<Parameters<ContractNoticeStaffDeps['recordNotice']>[0]> = []
  const sent: Array<Parameters<ContractNoticeStaffDeps['sendNotice']>[0]> = []
  const closed: string[] = []
  const d: ContractNoticeStaffDeps = {
    listDue: vi.fn(async () => options.due ?? []),
    getSource: vi.fn(async (companyId: string) => companyId === COMPANY ? (options.source === undefined ? fixedSource() : options.source) : null),
    recordNotice: vi.fn(async (input) => { recorded.push(input); return {} as never }),
    readContact: vi.fn(async () => CONTACT),
    loadAgreement: vi.fn(async (row) => noticeAgreement(row as DueContractNotice)),
    senderVerified: vi.fn(async () => options.verified ?? true),
    loadTemplate: vi.fn(async (_companyId, kind) => {
      const template = kind === 'fixed_term_end_notice' ? CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE
        : CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES.find((candidate) => candidate.template_key === ({ binding_end_notice: 'contract.renewal_information',
          term_end_reminder: 'contract.term_end_reminder', renewal_confirmation: 'contract.renewal_confirmation' } as Record<string, string>)[kind])
      return template ? { ...template, is_active: true } : null
    }),
    sendNotice: vi.fn(async (input) => { sent.push(input); return { outcome: 'sent' as const, logId: 'log-1', senderMode: 'verified_domain' } }),
    closeTask: vi.fn(async (_companyId: string, taskId: string) => { closed.push(taskId) }),
    recordLegalEvent: vi.fn(async () => 'legal-2'),
    loadTask: vi.fn(async (companyId: string, taskId: string) => companyId === COMPANY && taskId === TASK ? (options.task === undefined ? mainTask() : options.task) : null),
  }
  return { d, recorded, sent, closed }
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ContractNoticeStaffError) return error.code
    throw error
  }
  throw new Error('expected a refusal')
}

beforeEach(() => vi.clearAllMocks())

describe('fixed-term prepared notice from main task', () => {
  it('sends contract.end_information once, records the notice and the 11 § record linked to the task, and closes the task', async () => {
    const { d, recorded, sent, closed } = deps()
    const result = await sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' }, d)
    expect(result).toEqual({ status: 'sent', logId: 'log-1', legalRecordId: 'legal-2' })
    expect(sent[0]).toMatchObject({ kind: 'fixed_term_end_notice', termEndOn: ENDS, to: 'faktura.anna@example.invalid', actorUserId: USER })
    expect(sent[0].variables.after_term_text).toContain('Rörligt månadspris')
    expect(d.recordLegalEvent).toHaveBeenCalledWith({
      companyId: COMPANY, kind: 'contract_end_notice', customerId: noticeRow().customer_id, contractId: noticeRow().contract_id,
      occurredOn: '2026-12-15', dueBy: '2026-12-31', details: { contractEndsOn: ENDS, channel: 'email', noticeReference: TASK }, actorUserId: USER,
    })
    expect(recorded[0]).toMatchObject({ kind: 'fixed_term_end_notice', status: 'sent', channel: 'email', communicationLogId: 'log-1', operatorTaskId: TASK,
      details: { legal_record_pending: true, sent_late: false } })
    expect(recorded[1]).toMatchObject({ status: 'sent', details: { legal_record_pending: false, legal_record_id: 'legal-2' } })
    expect(closed).toEqual([TASK])
  })

  it('never twice: a sent notice here or an 11 § record of a dispatch by e-mail or post', async () => {
    const sentHere = deps({ source: fixedSource({ notices: [{ id: 'n1', kind: 'fixed_term_end_notice', status: 'sent', channel: 'email', due_by: '2026-12-31', sent_at: 'x', operator_task_id: TASK, communication_log_id: 'log-0' }] }) })
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' }, sentHere.d))).toBe('already_sent')
    const posted = deps({ source: fixedSource({ end_notice_records: [{ id: 'r2', occurred_on: '2026-12-10', due_by: '2026-12-31', channel: 'post', contract_ends_on: ENDS, notice_reference: 'brev', closed_at: null }] }) })
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' }, posted.d))).toBe('already_sent')
    expect(sentHere.sent).toHaveLength(0)
    expect(posted.sent).toHaveLength(0)
  })

  it('same day as main handoff record: the notice is sent and the record is written by the next run', async () => {
    const { d, recorded, closed } = deps()
    d.recordLegalEvent = vi.fn(async () => { throw new Error('duplicate key value violates unique constraint "customer_legal_records_identity_v2_uidx"') })
    const result = await sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-01' }, d)
    expect(result).toEqual({ status: 'sent', logId: 'log-1', legalRecordId: null })
    expect(recorded).toHaveLength(1)
    expect(recorded[0].details).toMatchObject({ legal_record_pending: true })
    expect(closed).toEqual([TASK])
  })

  it('not before 90 days before the end; a late send is recorded as late; not after the end', async () => {
    const early = deps()
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-11-30' }, early.d))).toBe('too_early')
    const late = deps()
    await sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2027-01-10' }, late.d)
    expect(late.recorded[0].details).toMatchObject({ sent_late: true })
    const ended = deps()
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2027-03-02' }, ended.d))).toBe('contract_ended')
  })

  it('only main task of this company, still open, for the contract and end date it names', async () => {
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: OTHER_COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' }, deps().d))).toBe('task_not_found')
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' },
      deps({ task: mainTask({ task_type: 'contract_renewal_notice_manual' }) }).d))).toBe('task_not_found')
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' },
      deps({ task: mainTask({ status: 'done' }) }).d))).toBe('task_closed')
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' },
      deps({ source: fixedSource({ term_end_on: '2027-04-01' }) }).d))).toBe('term_end_moved')
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' },
      deps({ source: fixedSource({ termination_notice_date: '2026-11-01' }) }).d))).toBe('contract_not_active')
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' },
      deps({ source: fixedSource({ customer_id: '00000000-0000-4000-8000-0000000000c9' }) }).d))).toBe('contract_not_found')
  })

  it('needs the agreed e-mail or staff confirmation, the follow-on terms and the verified sender', async () => {
    const paper = fixedSource({ price_snapshot_invoice_delivery_method: 'paper' })
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' }, deps({ source: paper }).d))).toBe('email_channel_not_agreed')
    const confirmed = deps({ source: paper })
    await sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15', channelConfirmed: true }, confirmed.d)
    expect(confirmed.sent[0]).toMatchObject({ to: 'faktura.anna@example.invalid', metadata: expect.objectContaining({ channel_confirmed_by_staff: true }) })
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' },
      deps({ source: fixedSource({ follow_on_product_name: null, follow_on_price_reference: null, follow_on_notice_months: null }) }).d))).toBe('facts_missing')
    const unverified = deps({ verified: false })
    expect(await refusal(sendFixedTermEndNoticeFromTask({ companyId: COMPANY, taskId: TASK, actorUserId: USER, today: '2026-12-15' }, unverified.d))).toBe('verified_sender_required')
    expect(unverified.sent).toHaveLength(0)
  })

  it('registering a posted notice writes the post record linked to the task', async () => {
    const { d, recorded, closed } = deps()
    await registerContractNoticeSentByPost({ companyId: COMPANY, actorUserId: USER, today: '2026-12-15', postedOn: '2026-12-14', taskId: TASK }, d)
    expect(recorded[0]).toMatchObject({ kind: 'fixed_term_end_notice', status: 'sent', channel: 'post', communicationLogId: null, details: expect.objectContaining({ posted_on: '2026-12-14' }) })
    expect(d.recordLegalEvent).toHaveBeenCalledWith(expect.objectContaining({ details: { contractEndsOn: ENDS, channel: 'post', noticeReference: TASK } }))
    expect(closed).toEqual([TASK])
    expect(await refusal(registerContractNoticeSentByPost({ companyId: COMPANY, actorUserId: USER, today: '2026-12-15', postedOn: '2026-12-16', taskId: TASK }, deps().d))).toBe('posted_on_invalid')
  })
})

describe('renewing contract notice sent by staff', () => {
  it('inside the window: sends and closes the task', async () => {
    const { d, recorded, closed } = deps({ due: [dueRow({ operator_task_id: 'task-r' })] })
    expect(await sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'binding_end_notice', actorUserId: USER, today: '2026-12-05' }, d))
      .toEqual({ status: 'sent', logId: 'log-1' })
    expect(d.listDue).toHaveBeenCalledWith({ today: '2026-12-05', limit: 10, companyId: COMPANY, contractId: noticeRow().contract_id, includeEarly: true })
    expect(recorded[0]).toMatchObject({ status: 'sent', channel: 'email', actorUserId: USER })
    expect(closed).toEqual(['task-r'])
  })

  it('refuses outside the window, missing facts, a fixed-term kind; staff may confirm the tills vidare renewal', async () => {
    expect(await refusal(sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'binding_end_notice', actorUserId: USER, today: '2026-12-05' }, deps().d))).toBe('not_due')
    expect(await refusal(sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'fixed_term_end_notice', actorUserId: USER, today: '2026-12-05' }, deps().d))).toBe('kind_invalid')
    const conflict = [dueRow({ auto_renew_term_months: 24 })]
    expect(await refusal(sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'binding_end_notice', actorUserId: USER, today: '2026-12-05' }, deps({ due: conflict }).d))).toBe('facts_missing')
    const confirmed = deps({ due: conflict })
    await sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'binding_end_notice', actorUserId: USER, today: '2026-12-05', renewalTermConfirmed: true }, confirmed.d)
    expect(confirmed.recorded[0].details).toMatchObject({ renewal_term_confirmed_by_staff: true })
  })

  it('renewing fixed price: a company choice is locked when staff send early; without a choice nothing is sent', async () => {
    const fixedDue = [dueRow({ contract_type: 'fixed', fixed_price_ore_per_kwh: 89, ...FOLLOW_ON, operator_task_id: 'task-r' })]
    const base = { id: 'decision-1', company_id: COMPANY, customer_id: noticeRow().customer_id, contract_id: noticeRow().contract_id,
      effective_on: ENDS, price_area: 'SE3', choice: 'new_prices' as const, decided_by: 'company' as const, price_change_reason: 'Våra inköpskostnader för el har ökat.',
      spot_markup_ore_per_kwh: null, variable_terms: null, continued_snapshot_id: null, fixed_price_ore_per_kwh: '92.5',
      monthly_fee_sek: null, price_option_id: null, product_name: null, choice_due_by: '2026-12-15', lock_on: '2026-12-16',
      blocked_reason: null, blocking_task_id: null }
    let stored = { ...base, status: 'decided' as 'decided' | 'locked' | 'awaiting_company', successor_snapshot_id: null as string | null, locked_on: null as string | null }
    const chosen = deps({ due: fixedDue })
    chosen.d.loadRenewalPrice = vi.fn(async (companyId: string) => companyId === COMPANY ? stored : null)
    chosen.d.lockRenewalPrice = vi.fn(async () => {
      stored = { ...stored, status: 'locked', successor_snapshot_id: 'snap-2', locked_on: '2026-12-05' }
      return { ...stored, unchanged: false }
    })
    expect(await sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'binding_end_notice', actorUserId: USER, today: '2026-12-05' }, chosen.d))
      .toEqual({ status: 'sent', logId: 'log-1' })
    expect(chosen.d.lockRenewalPrice).toHaveBeenCalledWith({ companyId: COMPANY, contractId: noticeRow().contract_id, effectiveOn: ENDS,
      today: '2026-12-05', blockingTaskId: null, actorUserId: USER })
    expect(chosen.sent[0].variables.price_after_term).toContain('fast elpris 115,625 öre/kWh inkl. moms')
    expect(chosen.recorded[0].details).toMatchObject({ renewal_price: { fixed_price_ore_per_kwh: 92.5, monthly_fee_sek: 0 } })

    stored = { ...base, status: 'awaiting_company', successor_snapshot_id: null, locked_on: null }
    const none = deps({ due: fixedDue })
    none.d.loadRenewalPrice = vi.fn(async () => stored)
    none.d.lockRenewalPrice = vi.fn()
    expect(await refusal(sendContractNoticeNow({ companyId: COMPANY, contractId: noticeRow().contract_id, kind: 'binding_end_notice', actorUserId: USER, today: '2026-12-05' }, none.d)))
      .toBe('facts_missing')
    expect(none.d.lockRenewalPrice).not.toHaveBeenCalled()
    expect(none.sent).toHaveLength(0)
  })

  it('registers a posted renewing notice with its own deadline', async () => {
    const source = { ...noticeRow(), status: 'active', auto_renew_enabled: true, termination_notice_date: null, notices: [], end_notice_records: [] }
    const { d, recorded } = deps({ source })
    await registerContractNoticeSentByPost({ companyId: COMPANY, actorUserId: USER, today: '2026-12-15', postedOn: '2026-12-15', contractId: noticeRow().contract_id, kind: 'binding_end_notice' }, d)
    expect(recorded[0]).toMatchObject({ kind: 'binding_end_notice', status: 'sent', channel: 'post', dueBy: '2026-12-31', details: expect.objectContaining({ posted_outside_window: false }) })
  })

  it('a posted notice of a fixed price records the locked price only when staff say the letter stated it', async () => {
    const source = { ...noticeRow(), contract_type: 'fixed', status: 'active', auto_renew_enabled: true, termination_notice_date: null, notices: [], end_notice_records: [] }
    const locked = { id: 'decision-1', company_id: COMPANY, customer_id: noticeRow().customer_id, contract_id: noticeRow().contract_id, effective_on: ENDS,
      price_area: 'SE3', status: 'locked' as const, choice: 'new_prices' as const, decided_by: 'company' as const, fixed_price_ore_per_kwh: '92.5', monthly_fee_sek: null,
      price_option_id: null, product_name: null, choice_due_by: '2026-12-15', lock_on: '2026-12-16', blocked_reason: null, blocking_task_id: null,
      successor_snapshot_id: 'snap-2', locked_on: '2026-12-16' }
    const register = async (statesRenewalPrice: boolean | null, postedOn: string) => {
      const { d, recorded } = deps({ source })
      d.loadRenewalPrice = vi.fn(async (companyId: string) => companyId === COMPANY ? locked : null)
      const run = registerContractNoticeSentByPost({ companyId: COMPANY, actorUserId: USER, today: '2027-01-05', postedOn,
        contractId: noticeRow().contract_id, kind: 'binding_end_notice', statesRenewalPrice }, d)
      return { run, recorded }
    }
    const stated = await register(true, '2026-12-30')
    await stated.run
    expect(stated.recorded[0].details).toMatchObject({ posted_on: '2026-12-30', posted_outside_window: false,
      renewal_price: { fixed_price_ore_per_kwh: 92.5, monthly_fee_sek: 0 } })
    const without = await register(false, '2026-12-30')
    await without.run
    expect(without.recorded[0].details).not.toHaveProperty('renewal_price')
    const unanswered = await register(null, '2026-12-30')
    expect(await refusal(unanswered.run)).toBe('renewal_price_answer_required')
    expect(unanswered.recorded).toHaveLength(0)
  })
})
