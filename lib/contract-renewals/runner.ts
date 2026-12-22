// QB23: the daily run of renewal notices for contracts that renew automatically.
//
// The statutory notices come first: the price step only runs before the notices that state its price
// (fixed price and mixed), so a slow or long price step can never use up the time of the others. The
// whole run has a time budget; what it did not reach is reported and comes first the next day.
//
// 0. Cancel open notices whose contract no longer qualifies (terminated, no longer renewing,
//    moved binding end, a planned contract change or a withdrawal, a reminder whose window has passed).
// 1. QB23 renewal pricing (lib/contract-renewals/renewalPriceRunner.ts), after the notices that state
//    no chosen price: remind companies and lock the price after the binding end of renewing
//    fixed-price contracts, so a notice prepared on the lock day states the locked price.
// 2. For every due notice (gridex_list_due_contract_renewal_notices_v1): build the facts, check
//    the agreed channel, the company's template and the verified sender, and then send, hold,
//    hand to an operator task or skip (lib/contract-renewals/verdict.ts). Each contract is
//    isolated: one failure never stops the rest.
// 3. Write the 11 § legal record of fixed-term notices that staff sent on a day the record could
//    not be written (lib/contract-renewals/staff.ts).
// Fixed-term contracts' 11 § notices are not sent here: main's producer
// (lib/customer-legal/contractEndNotices.ts) hands them to an operator task, and staff send the
// prepared notice from it.
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { readCustomerServiceContact } from '@/lib/email/withdrawalLateNotice'
import { strictIsoDate } from '@/lib/time/stockholm'
import {
  cancelStaleContractNotices,
  listDueContractNotices,
  listPendingEndNoticeReceipts,
  recordContractNotice,
  type PendingEndNoticeReceipt,
} from './db'
import { loadNoticeAgreement } from './agreement'
import { buildContractNoticeFacts } from './facts'
import { closeContractNoticeTask, ensureContractNoticeTask } from './operatorTask'
import { loadLockedRenewalPrice, statedRenewalPrice, type RenewalPriceDecision } from './renewalPrice'
import { getRenewalPriceDecision } from './renewalPriceDb'
import { runContractRenewalPriceStep, type RenewalPriceStepResult } from './renewalPriceRunner'
import { companySenderVerified, loadNoticeTemplate, sendContractNoticeEmail, type NoticeSendOutcome } from './send'
import type { ContractNoticeKind, DueContractNotice, NoticeCompanyContact } from './types'
import {
  agreedEmailChannel,
  assessContractNotice,
  checkNoticeTemplate,
  followOnTextsHaveMarketing,
  manualPostPeriodReached,
  marketingFindings,
  type NoticeReason,
} from './verdict'

export type ContractRenewalRunResult = {
  scanned: number
  sent: number
  held: number
  manual: number
  cancelled: number
  failed: number
  receipts: number
  /** Due notices this run did not reach (time or row limit). They come first in the next run. */
  notReached: number
  /** QB23 renewal pricing step; absent when the deps run no price step. */
  prices?: RenewalPriceStepResult
}

export type ContractRenewalRunnerDeps = {
  cancelStale: typeof cancelStaleContractNotices
  listDue: typeof listDueContractNotices
  listPendingReceipts: typeof listPendingEndNoticeReceipts
  recordNotice: typeof recordContractNotice
  readContact: (companyId: string) => Promise<NoticeCompanyContact>
  loadAgreement: typeof loadNoticeAgreement
  senderVerified: typeof companySenderVerified
  loadTemplate: typeof loadNoticeTemplate
  sendNotice: typeof sendContractNoticeEmail
  ensureTask: typeof ensureContractNoticeTask
  closeTask: typeof closeContractNoticeTask
  recordLegalEvent: typeof recordCustomerLegalEvent
  /** QB23 renewal pricing: the daily price step and the decision a fixed-price notice states. */
  runPriceStep?: typeof runContractRenewalPriceStep
  loadRenewalPrice?: (companyId: string, contractId: string) => Promise<RenewalPriceDecision | null>
}

export const defaultContractRenewalRunnerDeps: ContractRenewalRunnerDeps = {
  cancelStale: cancelStaleContractNotices,
  listDue: listDueContractNotices,
  listPendingReceipts: listPendingEndNoticeReceipts,
  recordNotice: recordContractNotice,
  readContact: readCustomerServiceContact,
  senderVerified: companySenderVerified,
  loadTemplate: loadNoticeTemplate,
  sendNotice: sendContractNoticeEmail,
  ensureTask: ensureContractNoticeTask,
  closeTask: closeContractNoticeTask,
  recordLegalEvent: recordCustomerLegalEvent,
  runPriceStep: runContractRenewalPriceStep,
  loadRenewalPrice: getRenewalPriceDecision,
  loadAgreement: loadNoticeAgreement,
}

/** Seconds from the start of the run; the route is stopped by the platform after 300. */
export const RUN_BUDGET = { firstNotices: 150, prices: 210, notices: 265 } as const

/** A notice that states the price chosen for the time after the binding end waits for the price step. */
function statesChosenPrice(row: DueContractNotice): boolean {
  return row.kind === 'binding_end_notice' && row.source === 'renewing' && (row.contract_type === 'fixed' || row.contract_type === 'mixed')
}

const STALE_LIMIT = 500
const RECEIPT_LIMIT = 100

/** Per-run, per-company cache: one contact, sender and template read per company and kind. */
function companyCache(deps: ContractRenewalRunnerDeps) {
  const contacts = new Map<string, Promise<NoticeCompanyContact>>()
  const senders = new Map<string, Promise<boolean>>()
  const templates = new Map<string, ReturnType<typeof loadNoticeTemplate>>()
  return {
    contact: (companyId: string) => {
      if (!contacts.has(companyId)) contacts.set(companyId, deps.readContact(companyId))
      return contacts.get(companyId) as Promise<NoticeCompanyContact>
    },
    sender: (companyId: string) => {
      if (!senders.has(companyId)) senders.set(companyId, deps.senderVerified(companyId))
      return senders.get(companyId) as Promise<boolean>
    },
    template: (companyId: string, kind: ContractNoticeKind) => {
      const key = `${companyId}:${kind}`
      if (!templates.has(key)) templates.set(key, deps.loadTemplate(companyId, kind))
      return templates.get(key) as ReturnType<typeof loadNoticeTemplate>
    },
  }
}

type Counted = 'sent' | 'held' | 'manual' | 'cancelled' | 'failed'

function base(row: DueContractNotice) {
  return {
    companyId: row.company_id,
    customerId: row.customer_id,
    contractId: row.contract_id,
    kind: row.kind,
    termEndOn: row.term_end_on,
    dueBy: row.due_by,
  }
}

async function toTask(deps: ContractRenewalRunnerDeps, row: DueContractNotice, today: string,
  status: 'manual_review_required' | 'manual_post_required', reasons: NoticeReason[], variables: Record<string, string> | null): Promise<Counted> {
  const taskId = await deps.ensureTask({ ...base(row), today, status, reasons, variables })
  await deps.recordNotice({ ...base(row), status, operatorTaskId: taskId, heldReason: reasons[0] ?? null, details: { reasons } })
  return 'manual'
}

async function afterSend(deps: ContractRenewalRunnerDeps, row: DueContractNotice, today: string, outcome: NoticeSendOutcome,
  details: Record<string, unknown>, variables: Record<string, string>): Promise<Counted> {
  const optional = row.kind === 'term_end_reminder'
  switch (outcome.outcome) {
    case 'sent':
      await deps.recordNotice({ ...base(row), status: 'sent', channel: 'email', communicationLogId: outcome.logId, details: { ...details, reasons: [] } })
      if (row.operator_task_id) await deps.closeTask(row.company_id, row.operator_task_id, null)
      return 'sent'
    case 'held':
      if (!optional && manualPostPeriodReached(today, row.due_by)) {
        return toTask(deps, row, today, 'manual_post_required', ['verified_sender_required'], variables)
      }
      await deps.recordNotice({ ...base(row), status: 'held_unverified_sender', heldReason: 'verified_sender_required', details: { ...details, reasons: ['verified_sender_required'] } })
      return 'held'
    case 'skipped':
      if (optional) {
        await deps.recordNotice({ ...base(row), status: 'cancelled', heldReason: 'email_event_disabled', details: { reasons: ['email_event_disabled'] } })
        return 'cancelled'
      }
      return toTask(deps, row, today, 'manual_review_required', ['email_event_disabled'], variables)
    case 'failed':
      if (!optional && manualPostPeriodReached(today, row.due_by)) {
        return toTask(deps, row, today, 'manual_post_required', ['email_send_failed'], variables)
      }
      await deps.recordNotice({ ...base(row), status: 'failed', heldReason: 'email_send_failed', details: { ...details, reasons: ['email_send_failed'] } })
      return 'failed'
  }
}

/** One due notice. Exported for tests; the run isolates every call. */
export async function processDueContractNotice(deps: ContractRenewalRunnerDeps, cache: ReturnType<typeof companyCache>,
  row: DueContractNotice, today: string): Promise<Counted> {
  if (row.source !== 'renewing' && row.kind !== 'term_end_reminder') throw new Error('contract_renewal_notice_kind_source_mismatch')
  const contact = await cache.contact(row.company_id)
  const renewalPrice = await loadLockedRenewalPrice(deps.loadRenewalPrice, row)
  const facts = buildContractNoticeFacts({ row, kind: row.kind, contact, renewalPrice, agreement: await deps.loadAgreement(row) })
  const channel = agreedEmailChannel(row)
  const template = checkNoticeTemplate(row.kind, await cache.template(row.company_id, row.kind))
  const usesFollowOn = facts.ok ? facts.facts.priceModel === 'follow_on' : row.source === 'fixed_term'
  const verdict = assessContractNotice({
    kind: row.kind,
    today,
    dueBy: row.due_by,
    factsReasons: facts.ok ? [] : facts.reasons,
    channel,
    senderVerified: await cache.sender(row.company_id),
    template,
    followOnMarketing: (usesFollowOn && followOnTextsHaveMarketing(row)) ||
      (renewalPrice !== null && marketingFindings(`${renewalPrice.productLabel} ${renewalPrice.changeReason ?? ''}`).length > 0),
  })
  const variables = facts.ok ? facts.facts.variables : null
  const details: Record<string, unknown> = {
    price_model: facts.ok ? facts.facts.priceModel : null,
    channel_evidence: channel.agreed ? channel.evidence : null,
  }
  // The price a sent notice stated: only then may the locked price start to apply and be billed.
  const sentDetails = { ...details, ...statedRenewalPrice(renewalPrice) }
  switch (verdict.action) {
    case 'send': {
      const outcome = await deps.sendNotice({ ...base(row), to: verdict.to, variables: variables as Record<string, string>, actorUserId: null })
      return afterSend(deps, row, today, outcome, outcome.outcome === 'sent' ? sentDetails : details, variables as Record<string, string>)
    }
    case 'hold':
      await deps.recordNotice({ ...base(row), status: 'held_unverified_sender', heldReason: verdict.reasons[0], details: { ...details, reasons: verdict.reasons } })
      return 'held'
    case 'manual':
      return toTask(deps, row, today, verdict.status, verdict.reasons, variables)
    case 'skip':
      await deps.recordNotice({ ...base(row), status: 'cancelled', heldReason: verdict.reasons[0] ?? null, details: { ...details, reasons: verdict.reasons } })
      return 'cancelled'
  }
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? '')
  return (error as { code?: string } | null)?.code === '23505' || /duplicate key|unique constraint/i.test(message)
}

/** Writes the 11 § record of a staff-sent fixed-term notice that could not be written at sending. */
export async function completePendingEndNoticeReceipt(deps: ContractRenewalRunnerDeps, receipt: PendingEndNoticeReceipt, today: string): Promise<boolean> {
  let legalRecordId: string
  try {
    legalRecordId = await deps.recordLegalEvent({
      companyId: receipt.company_id,
      kind: 'contract_end_notice',
      customerId: receipt.customer_id,
      contractId: receipt.contract_id,
      occurredOn: today,
      dueBy: receipt.due_by,
      details: { contractEndsOn: receipt.term_end_on, channel: receipt.channel, noticeReference: receipt.operator_task_id ?? receipt.id },
      actorUserId: receipt.sent_by,
    })
  } catch (error) {
    // Still the same day as another record of this contract: try again on the next run.
    if (isUniqueViolation(error)) return false
    throw error
  }
  await deps.recordNotice({
    companyId: receipt.company_id,
    customerId: receipt.customer_id,
    contractId: receipt.contract_id,
    kind: 'fixed_term_end_notice',
    termEndOn: receipt.term_end_on,
    dueBy: receipt.due_by,
    status: 'sent',
    channel: receipt.channel,
    communicationLogId: receipt.communication_log_id,
    details: { legal_record_pending: false, legal_record_id: legalRecordId, legal_record_on: today },
  })
  return true
}

export async function runContractRenewalNotices(input: { today: string; limit: number },
  deps: ContractRenewalRunnerDeps = defaultContractRenewalRunnerDeps, clock: () => number = Date.now): Promise<ContractRenewalRunResult> {
  const today = strictIsoDate(input.today, 'today')
  const limit = Math.min(Math.max(Math.floor(input.limit), 1), 500)
  const started = clock()
  const before = (seconds: number) => clock() - started < seconds * 1000
  const result: ContractRenewalRunResult = { scanned: 0, sent: 0, held: 0, manual: 0, cancelled: 0, failed: 0, receipts: 0, notReached: 0 }
  result.cancelled += await deps.cancelStale(today, STALE_LIMIT)
  const rows = await deps.listDue({ today, limit })
  result.scanned = rows.length
  const cache = companyCache(deps)
  let reached = 0
  const process = async (batch: DueContractNotice[], seconds: number) => {
    for (const [index, row] of batch.entries()) {
      if (!before(seconds)) return batch.slice(index)
      reached += 1
      try {
        result[await processDueContractNotice(deps, cache, row, today)] += 1
      } catch (error) {
        result.failed += 1
        console.error('[contract-renewal-notices] notice failed', {
          companyId: row?.company_id, contractId: row?.contract_id, kind: row?.kind,
          error: error instanceof Error ? error.message : 'unknown',
        })
        // The attempt is kept, so tomorrow's list takes the company's untried notices before this one.
        await deps.recordNotice({ ...base(row), status: 'failed', heldReason: 'unexpected_error', operatorTaskId: row.operator_task_id, details: {} }).catch(() => undefined)
      }
    }
    return []
  }
  const waiting = rows.filter(statesChosenPrice)
  const first = rows.filter((row) => !statesChosenPrice(row))
  const left = await process(first, waiting.length > 0 ? RUN_BUDGET.firstNotices : RUN_BUDGET.prices)
  if (deps.runPriceStep) {
    // Its own failures are counted inside; a failure of the whole step never stops the notices.
    try {
      result.prices = await deps.runPriceStep({ today, limit: 1000, mayContinue: () => before(RUN_BUDGET.prices) })
      result.failed += result.prices.failed
    } catch (error) {
      result.failed += 1
      console.error('[contract-renewal-notices] price step failed', { error: error instanceof Error ? error.message : 'unknown' })
    }
  }
  await process([...waiting, ...left], RUN_BUDGET.notices)
  result.notReached = Math.max(rows.length, Number(rows[0]?.due_total ?? 0)) - reached
  if (result.notReached > 0) {
    console.warn('[contract-renewal-notices] due notices not reached', { today, notReached: result.notReached, reached })
  }
  for (const receipt of await deps.listPendingReceipts(RECEIPT_LIMIT)) {
    try {
      if (await completePendingEndNoticeReceipt(deps, receipt, today)) result.receipts += 1
    } catch (error) {
      result.failed += 1
      console.error('[contract-renewal-notices] legal record failed', {
        companyId: receipt.company_id, contractId: receipt.contract_id,
        error: error instanceof Error ? error.message : 'unknown',
      })
    }
  }
  return result
}

export { companyCache as createContractNoticeCompanyCache }
