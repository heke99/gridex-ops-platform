// QB23 (owner request 2026-12-20): the daily run of renewal notices. Auto-send only when the
// customer agreed to e-mail, the follow-on terms are known, the company's verified sender is in
// place and the content has no marketing; otherwise an operator task (11 § and 15 § kinds) or a
// skipped reminder. A held notice stays due and is retried, never sent from the platform sender.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))


vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/email/withdrawalLateNotice', () => ({ readCustomerServiceContact: vi.fn() }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: vi.fn() }))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: vi.fn() }))

import {
  completePendingEndNoticeReceipt,
  runContractRenewalNotices,
  type ContractRenewalRunnerDeps,
} from '@/lib/contract-renewals/runner'
import { CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/contractRenewalEmails'
import type { ContractNoticeKind, DueContractNotice } from '@/lib/contract-renewals/types'
import { CONTACT, FOLLOW_ON, dueRow, noticeAgreement } from './helpers/contractRenewalFixtures'

const COMPANY_B = '00000000-0000-4000-8000-0000000000b1'
const TODAY = '2026-12-16'

type Recorded = Parameters<ContractRenewalRunnerDeps['recordNotice']>[0]

type Decision = NonNullable<Awaited<ReturnType<NonNullable<ContractRenewalRunnerDeps['loadRenewalPrice']>>>>

function lockedDecision(overrides: Partial<Decision> = {}): Decision {
  return { id: 'decision-1', company_id: dueRow().company_id, customer_id: dueRow().customer_id, contract_id: dueRow().contract_id,
    effective_on: '2027-03-01', price_area: 'SE3', status: 'locked', choice: 'new_prices', decided_by: 'company',
    fixed_price_ore_per_kwh: '99.5000', monthly_fee_sek: '39.00', price_option_id: null, product_name: null, choice_due_by: '2026-12-15',
    lock_on: '2026-12-16', blocked_reason: null, blocking_task_id: null, successor_snapshot_id: 'snapshot-2', locked_on: '2026-12-16',
    price_change_reason: 'Våra inköpskostnader för el har ökat.', spot_markup_ore_per_kwh: null, variable_terms: null, continued_snapshot_id: null, ...overrides }
}

function deps(rows: DueContractNotice[], options: { verified?: Record<string, boolean>; send?: ContractRenewalRunnerDeps['sendNotice'];
  decision?: Decision | null } = {}) {
  const recorded: Recorded[] = []
  const tasks: Array<Parameters<ContractRenewalRunnerDeps['ensureTask']>[0]> = []
  const closed: Array<[string, string]> = []
  const sent: Array<Parameters<ContractRenewalRunnerDeps['sendNotice']>[0]> = []
  const templates = Object.fromEntries(CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES.map((template) => [template.template_key, template]))
  const d: ContractRenewalRunnerDeps = {
    cancelStale: vi.fn(async () => 2),
    listDue: vi.fn(async () => rows),
    listPendingReceipts: vi.fn(async () => []),
    recordNotice: vi.fn(async (input: Recorded) => { recorded.push(input); return {} as never }),
    readContact: vi.fn(async (companyId: string) => ({ ...CONTACT, companyName: companyId === COMPANY_B ? 'Beta El' : 'Alpha El' })),
    senderVerified: vi.fn(async (companyId: string) => options.verified?.[companyId] ?? true),
    loadTemplate: vi.fn(async (_companyId: string, kind: ContractNoticeKind) => {
      const key = { binding_end_notice: 'contract.renewal_information', term_end_reminder: 'contract.term_end_reminder',
        renewal_confirmation: 'contract.renewal_confirmation', fixed_term_end_notice: 'contract.end_information' }[kind]
      const template = templates[key]
      return template ? { ...template, is_active: true } : null
    }),
    sendNotice: vi.fn(async (input) => {
      sent.push(input)
      return options.send ? options.send(input) : { outcome: 'sent' as const, logId: `log-${input.contractId.slice(-3)}-${input.kind}`, senderMode: 'verified_domain' }
    }),
    ensureTask: vi.fn(async (input) => { tasks.push(input); return `task-${input.kind}` }),
    closeTask: vi.fn(async (companyId: string, taskId: string) => { closed.push([companyId, taskId]) }),
    recordLegalEvent: vi.fn(async () => 'legal-1'),
    loadRenewalPrice: vi.fn(async () => options.decision ?? null),
    loadAgreement: vi.fn(async (row) => noticeAgreement(row as DueContractNotice)),
  }
  return { d, recorded, tasks, closed, sent }
}

beforeEach(() => vi.clearAllMocks())

describe('runner: send, hold, task or skip', () => {
  it('sends from the verified company sender with the agreed address and records the log, closing an open task', async () => {
    const { d, recorded, sent, closed } = deps([dueRow({ operator_task_id: 'task-old' })])
    const result = await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)
    expect(result).toEqual({ scanned: 1, sent: 1, held: 0, manual: 0, cancelled: 2, failed: 0, receipts: 0, notReached: 0 })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ kind: 'binding_end_notice', to: 'faktura.anna@example.invalid', termEndOn: '2027-03-01', actorUserId: null })
    expect(sent[0].variables.term_end_date).toBe('28 februari 2027')
    expect(recorded).toEqual([expect.objectContaining({ status: 'sent', channel: 'email', communicationLogId: 'log-101-binding_end_notice',
      details: expect.objectContaining({ channel_evidence: 'price_snapshot.invoice_delivery_method=email', price_model: 'same_terms', reasons: [] }) })])
    expect(closed).toEqual([[dueRow().company_id, 'task-old']])
    expect(d.listDue).toHaveBeenCalledWith({ today: TODAY, limit: 50 })
  })

  it('no agreed e-mail: a manual-post task with the prepared facts, nothing sent', async () => {
    const { d, recorded, tasks, sent } = deps([dueRow({ price_snapshot_invoice_delivery_method: 'paper' })])
    const result = await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)
    expect(result.manual).toBe(1)
    expect(sent).toHaveLength(0)
    expect(tasks[0]).toMatchObject({ status: 'manual_post_required', reasons: ['email_channel_not_agreed'], dueBy: '2026-12-31' })
    expect(tasks[0].variables?.price_after_term).toContain('Samma prisvillkor som i dag')
    expect(recorded[0]).toMatchObject({ status: 'manual_post_required', operatorTaskId: 'task-binding_end_notice', heldReason: 'email_channel_not_agreed' })
  })

  it('renewing fixed price without a locked price: review task without facts, never sent with an unknown price', async () => {
    for (const decision of [null, lockedDecision({ status: 'decided', locked_on: null, successor_snapshot_id: null }),
      lockedDecision({ status: 'blocked', blocked_reason: 'no_default_price' }), lockedDecision({ effective_on: '2028-03-01' }),
      lockedDecision({ company_id: COMPANY_B })]) {
      const { d, recorded, tasks, sent } = deps([dueRow({ contract_type: 'fixed', fixed_price_ore_per_kwh: 89, ...FOLLOW_ON })], { decision })
      await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)
      expect(sent).toHaveLength(0)
      expect(tasks[0]).toMatchObject({ status: 'manual_review_required', variables: null, reasons: ['renewal_price_unresolved'] })
      expect(recorded[0]).toMatchObject({ status: 'manual_review_required', heldReason: 'renewal_price_unresolved' })
    }
  })

  it('renewing fixed price: the notice states the locked new price, not the old fixed price or the follow-on text', async () => {
    const { d, sent, recorded } = deps([dueRow({ contract_type: 'fixed', fixed_price_ore_per_kwh: 89, ...FOLLOW_ON })], { decision: lockedDecision() })
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)).toMatchObject({ sent: 1 })
    expect(d.loadRenewalPrice).toHaveBeenCalledWith(dueRow().company_id, dueRow().contract_id)
    expect(sent[0].variables.price_after_term).toBe('Fast elpris: fast elpris 124,375 öre/kWh inkl. moms; månadsavgift 48,75 kr/mån inkl. moms. '
      + 'Priserna anges inklusive moms (25 %). Skäl till prisändringen: Våra inköpskostnader för el har ökat.')
    expect(sent[0].variables.after_term_text).toContain('Det tidigare fasta priset gäller inte efter bindningstiden')
    expect(sent[0].variables.after_term_text).not.toContain('Rörligt månadspris')
    expect(sent[0].variables.terms_summary_text).toContain('Pris efter bindningstiden: Fast elpris: fast elpris 124,375 öre/kWh inkl. moms')
    expect(recorded[0]).toMatchObject({ status: 'sent', details: expect.objectContaining({ price_model: 'renewal_price',
      renewal_price: { fixed_price_ore_per_kwh: 99.5, monthly_fee_sek: 39 } }) })
    // A notice that did not go out has stated nothing.
    const failed = deps([dueRow({ contract_type: 'fixed', fixed_price_ore_per_kwh: 89, ...FOLLOW_ON })], { decision: lockedDecision(),
      send: async () => ({ outcome: 'failed', error: 'provider' }) })
    await runContractRenewalNotices({ today: TODAY, limit: 50 }, failed.d)
    expect(failed.recorded[0].details).not.toHaveProperty('renewal_price')
  })

  it('sends notices without a chosen price first, then locks prices, then the notices that state them', async () => {
    const order: string[] = []
    const fixed = dueRow({ contract_id: 'fixed-1', contract_type: 'fixed' }), variable = dueRow({ contract_id: 'variable-1', contract_type: 'variable_monthly' })
    const { d } = deps([fixed, variable])
    d.runPriceStep = vi.fn(async () => { order.push('prices'); return { scanned: 2, reminded: 1, locked: 0, blocked: 0, cancelled: 0, failed: 1, oldPriceContinued: 0, oldPriceReview: 0 } })
    const agreement = d.loadAgreement
    d.loadAgreement = vi.fn(async (row) => { order.push((row as DueContractNotice).contract_id); return agreement(row) })
    const result = await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)
    expect(order).toEqual(['variable-1', 'prices', 'fixed-1'])
    expect(result).toMatchObject({ failed: 1, notReached: 0, prices: { scanned: 2, reminded: 1, failed: 1 } })
    // A failing price step never stops the notices.
    const broken = deps([dueRow({ contract_type: 'variable_monthly' })])
    broken.d.runPriceStep = vi.fn(async () => { throw new Error('down') })
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, broken.d)).toMatchObject({ sent: 1, failed: 1 })
  })

  it('a slow run stops in time, keeps time for the notices with a chosen price and says how many were left', async () => {
    let now = 0
    const rows = [...Array.from({ length: 300 }, (_, index) => dueRow({ contract_id: `v-${index}`, contract_type: 'variable_monthly' })),
      dueRow({ contract_id: 'fixed-1', contract_type: 'fixed' })].map((row) => ({ ...row, due_total: 900 }))
    const { d } = deps(rows)
    const seen: string[] = []
    const agreement = d.loadAgreement
    d.loadAgreement = vi.fn(async (row) => { now += 1000; seen.push((row as DueContractNotice).contract_id); return agreement(row) })
    let priceMayRun: boolean[] = []
    d.runPriceStep = vi.fn(async (input) => {
      priceMayRun = [input.mayContinue!()]; now += 70_000; priceMayRun.push(input.mayContinue!())
      return { scanned: 0, reminded: 0, locked: 0, blocked: 0, cancelled: 0, failed: 0, oldPriceContinued: 0, oldPriceReview: 0 }
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const result = await runContractRenewalNotices({ today: TODAY, limit: 500 }, d, () => now)
    expect(priceMayRun).toEqual([true, false])
    expect(seen).toContain('fixed-1')
    expect(now).toBeLessThan(270_000)
    expect(result.notReached).toBe(900 - seen.length)
    expect(warn).toHaveBeenCalledWith('[contract-renewal-notices] due notices not reached', expect.objectContaining({ notReached: 900 - seen.length }))
    warn.mockRestore()
  })

  it('unverified sender: held and retried, never sent; five days before the deadline a manual-post task', async () => {
    const early = deps([dueRow()], { verified: { [dueRow().company_id]: false } })
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, early.d)).toMatchObject({ held: 1, sent: 0, manual: 0 })
    expect(early.sent).toHaveLength(0)
    expect(early.recorded[0]).toMatchObject({ status: 'held_unverified_sender', heldReason: 'verified_sender_required' })
    expect(early.tasks).toHaveLength(0)

    const late = deps([dueRow()], { verified: { [dueRow().company_id]: false } })
    expect(await runContractRenewalNotices({ today: '2026-12-26', limit: 50 }, late.d)).toMatchObject({ held: 0, manual: 1 })
    expect(late.tasks[0]).toMatchObject({ status: 'manual_post_required', reasons: ['verified_sender_required'] })
  })

  it("maps sendCompanyEmail's held result to held, a disabled event to review and a failure to a retry", async () => {
    const held = deps([dueRow()], { send: async () => ({ outcome: 'held' }) })
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, held.d)).toMatchObject({ held: 1, sent: 0 })
    expect(held.recorded[0]).toMatchObject({ status: 'held_unverified_sender' })

    const skipped = deps([dueRow()], { send: async () => ({ outcome: 'skipped' }) })
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, skipped.d)).toMatchObject({ manual: 1 })
    expect(skipped.tasks[0]).toMatchObject({ status: 'manual_review_required', reasons: ['email_event_disabled'] })

    const failed = deps([dueRow()], { send: async () => ({ outcome: 'failed', error: 'provider' }) })
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, failed.d)).toMatchObject({ failed: 1 })
    expect(failed.recorded[0]).toMatchObject({ status: 'failed', heldReason: 'email_send_failed' })

    const failedLate = deps([dueRow()], { send: async () => ({ outcome: 'failed', error: 'provider' }) })
    expect(await runContractRenewalNotices({ today: '2026-12-27', limit: 50 }, failedLate.d)).toMatchObject({ manual: 1 })
    expect(failedLate.tasks[0]).toMatchObject({ status: 'manual_post_required', reasons: ['email_send_failed'] })
  })

  it('the optional reminder is cancelled when it cannot go out as written, never a task', async () => {
    const { d, recorded, tasks } = deps([dueRow({ kind: 'term_end_reminder', due_by: '2027-02-28', price_snapshot_invoice_delivery_method: 'paper' })])
    expect(await runContractRenewalNotices({ today: '2027-02-01', limit: 50 }, d)).toMatchObject({ cancelled: 3, manual: 0 })
    expect(tasks).toHaveLength(0)
    expect(recorded[0]).toMatchObject({ kind: 'term_end_reminder', status: 'cancelled', heldReason: 'email_channel_not_agreed' })
  })

  it('the renewal confirmation of a fixed-price contract states the locked area product and its price', async () => {
    const decision = lockedDecision({ choice: 'area_product', decided_by: 'default_area_product', fixed_price_ore_per_kwh: '95', monthly_fee_sek: null,
      product_name: 'Fast pris tills vidare', price_option_id: 'option-1', notice_stated: true })
    const { d, sent } = deps([dueRow({ kind: 'renewal_confirmation', due_by: '2027-03-31', contract_type: 'fixed', fixed_price_ore_per_kwh: 89, ...FOLLOW_ON })], { decision })
    expect(await runContractRenewalNotices({ today: '2027-03-01', limit: 50 }, d)).toMatchObject({ sent: 1 })
    expect(sent[0].variables.after_term_text).toBe('Avtalet gäller nu tills vidare som Fast pris tills vidare med det nya priset, utan ny bindningstid.')
    expect(sent[0].variables.price_after_term).toContain('Fast pris tills vidare: fast elpris 118,75 öre/kWh inkl. moms; ingen månadsavgift.')
  })

  it('isolates companies and failures: each company gets its own contact and sender, one failure does not stop the rest', async () => {
    const a = dueRow({ contract_id: '00000000-0000-4000-8000-000000000201' })
    const b = dueRow({ company_id: COMPANY_B, customer_id: '00000000-0000-4000-8000-0000000000c2', contract_id: '00000000-0000-4000-8000-000000000202' })
    const broken = dueRow({ contract_id: '00000000-0000-4000-8000-000000000203', term_end_on: 'inte ett datum' })
    const { d, sent, recorded } = deps([a, broken, b], { verified: { [COMPANY_B]: false } })
    const result = await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)
    expect(result).toMatchObject({ scanned: 3, sent: 1, held: 1, failed: 1 })
    expect(sent.map((row) => [row.companyId, row.variables.company_name])).toEqual([[a.company_id, 'Alpha El']])
    expect(recorded.find((row) => row.companyId === COMPANY_B)).toMatchObject({ status: 'held_unverified_sender', contractId: b.contract_id })
    expect(d.readContact).toHaveBeenCalledTimes(2)
    expect(d.senderVerified).toHaveBeenCalledTimes(2)
  })

  it('never handles a fixed-term 11 § notice (main hands it to staff)', async () => {
    const { d, sent } = deps([dueRow({ source: 'fixed_term', kind: 'binding_end_notice' })])
    expect(await runContractRenewalNotices({ today: TODAY, limit: 50 }, d)).toMatchObject({ failed: 1, sent: 0 })
    expect(sent).toHaveLength(0)
  })
})

describe('pending 11 § records of staff-sent fixed-term notices', () => {
  const receipt = {
    id: 'notice-1', company_id: dueRow().company_id, customer_id: dueRow().customer_id, contract_id: dueRow().contract_id,
    kind: 'fixed_term_end_notice' as const, term_end_on: '2027-03-01', due_by: '2026-12-31', channel: 'email' as const,
    communication_log_id: 'log-1', operator_task_id: 'task-main', sent_at: '2026-12-15T10:00:00Z', sent_by: 'user-1',
  }

  it('writes the record on a later day, linked to the task, and clears the flag', async () => {
    const { d, recorded } = deps([])
    expect(await completePendingEndNoticeReceipt(d, receipt, TODAY)).toBe(true)
    expect(d.recordLegalEvent).toHaveBeenCalledWith({
      companyId: receipt.company_id, kind: 'contract_end_notice', customerId: receipt.customer_id, contractId: receipt.contract_id,
      occurredOn: TODAY, dueBy: '2026-12-31', details: { contractEndsOn: '2027-03-01', channel: 'email', noticeReference: 'task-main' }, actorUserId: 'user-1',
    })
    expect(recorded[0]).toMatchObject({ status: 'sent', channel: 'email', communicationLogId: 'log-1', details: { legal_record_pending: false, legal_record_id: 'legal-1', legal_record_on: TODAY } })
  })

  it('a same-day record conflict is retried on the next run', async () => {
    const { d, recorded } = deps([])
    d.recordLegalEvent = vi.fn(async () => { throw new Error('duplicate key value violates unique constraint "customer_legal_records_identity_v2_uidx"') })
    expect(await completePendingEndNoticeReceipt(d, receipt, TODAY)).toBe(false)
    expect(recorded).toHaveLength(0)
    d.listPendingReceipts = vi.fn(async () => [receipt])
    expect(await runContractRenewalNotices({ today: TODAY, limit: 5 }, d)).toMatchObject({ receipts: 0, failed: 0 })
  })
})
