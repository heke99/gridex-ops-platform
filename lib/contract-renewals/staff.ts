// QB23: what staff do from the admin page Förlängningar (app/admin/contracts/forlangningar).
//
// - sendContractNoticeNow: a renewing contract's notice inside its window, for example from its
//   operator task. Staff may confirm two things the runner cannot prove: that the customer
//   agreed to e-mail (when the frozen invoice delivery method is not e-mail) and that the
//   contract runs on tills vidare without a new binding. Everything else (facts, template,
//   verified sender) must hold; nothing is invented.
// - sendFixedTermEndNoticeFromTask: the prepared 11 § notice of a fixed-term contract, in one
//   click from main's contract_end_notice_manual task. Never twice: not when this contract and
//   end date already have a sent notice here, nor an 11 § record of a dispatch by e-mail or post.
//   Never before the legal window (90 days before the end); a late send is recorded as late.
// - registerContractNoticeSentByPost: staff sent the notice by letter.
// QB23 renewal pricing: a renewing fixed-price contract's notice states the price locked for its
// binding end. A company choice not yet locked is locked when staff send the notice early (from
// 90 days before the end); without a choice the notice cannot be sent (no unknown price).
// Every call is scoped to one company: the contract, the task and the customer are read with
// the company and checked against each other.
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { readCustomerServiceContact } from '@/lib/email/withdrawalLateNotice'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { getContractNoticeSource, listDueContractNotices, recordContractNotice } from './db'
import { loadNoticeAgreement } from './agreement'
import { buildContractNoticeFacts } from './facts'
import { loadLockedRenewalPrice, statedRenewalPrice, usesRenewalPrice, type LockedRenewalPrice, type RenewalPriceDecision } from './renewalPrice'
import { renewalNoticeFirstDay, renewalNoticeLastDay } from './noticeDeadline'
import { getRenewalPriceDecision, lockRenewalPrice } from './renewalPriceDb'
import { CONTRACT_END_NOTICE_TASK_TYPE, closeContractNoticeTask } from './operatorTask'
import { companySenderVerified, loadNoticeTemplate, sendContractNoticeEmail } from './send'
import { RENEWING_NOTICE_KINDS, type ContractNoticeKind, type ContractNoticeSourceWithHistory, type NoticeCompanyContact } from './types'
import { agreedEmailChannel, checkNoticeTemplate, followOnTextsHaveMarketing, marketingFindings, noticeReasonText } from './verdict'

export type ContractNoticeStaffDeps = {
  listDue: typeof listDueContractNotices
  getSource: typeof getContractNoticeSource
  recordNotice: typeof recordContractNotice
  readContact: (companyId: string) => Promise<NoticeCompanyContact>
  senderVerified: typeof companySenderVerified
  loadTemplate: typeof loadNoticeTemplate
  sendNotice: typeof sendContractNoticeEmail
  closeTask: typeof closeContractNoticeTask
  recordLegalEvent: typeof recordCustomerLegalEvent
  loadTask: (companyId: string, taskId: string) => Promise<StaffTaskRow | null>
  loadAgreement: typeof loadNoticeAgreement
  /** QB23 renewal pricing: the decision a fixed-price notice states, and the early lock of a company choice. */
  loadRenewalPrice?: (companyId: string, contractId: string) => Promise<RenewalPriceDecision | null>
  lockRenewalPrice?: typeof lockRenewalPrice
}

export type StaffTaskRow = { id: string; customer_id: string | null; task_type: string; status: string; metadata: Record<string, unknown> | null }

async function loadTask(companyId: string, taskId: string): Promise<StaffTaskRow | null> {
  const query = tenantDb(companyId).from('customer_operation_tasks').select('id,customer_id,task_type,status,metadata') as {
    eq(column: 'id', value: string): { maybeSingle(): PromiseLike<{ data: StaffTaskRow | null; error: unknown }> }
  }
  const { data, error } = await query.eq('id', taskId).maybeSingle()
  if (error) throw error
  return data
}

export const defaultContractNoticeStaffDeps: ContractNoticeStaffDeps = {
  listDue: listDueContractNotices,
  getSource: getContractNoticeSource,
  recordNotice: recordContractNotice,
  readContact: readCustomerServiceContact,
  senderVerified: companySenderVerified,
  loadTemplate: loadNoticeTemplate,
  sendNotice: sendContractNoticeEmail,
  closeTask: closeContractNoticeTask,
  recordLegalEvent: recordCustomerLegalEvent,
  loadTask,
  loadRenewalPrice: getRenewalPriceDecision,
  loadAgreement: loadNoticeAgreement,
  lockRenewalPrice,
}

/** Locks a company choice that is not locked yet (staff send the notice before the lock day). */
async function lockChosenRenewalPrice(deps: ContractNoticeStaffDeps, row: { company_id: string; contract_id: string; term_end_on: string;
  source: string; contract_type: string | null }, today: string, actorUserId: string): Promise<void> {
  if (!usesRenewalPrice(row) || !deps.loadRenewalPrice || !deps.lockRenewalPrice) return
  const decision = await deps.loadRenewalPrice(row.company_id, row.contract_id)
  if (!decision || decision.effective_on !== row.term_end_on || decision.status !== 'decided') return
  await deps.lockRenewalPrice({ companyId: row.company_id, contractId: row.contract_id, effectiveOn: row.term_end_on, today,
    blockingTaskId: null, actorUserId })
}

/** A refusal staff can act on; the message is Swedish and safe to show. */
export class ContractNoticeStaffError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'ContractNoticeStaffError'
    this.code = code
  }
}

const refuse = (code: string, message: string): never => { throw new ContractNoticeStaffError(code, message) }
const OPEN_TASK = ['open', 'in_progress', 'blocked']

function recipient(row: Parameters<typeof agreedEmailChannel>[0], channelConfirmed: boolean): string {
  const channel = agreedEmailChannel(row)
  if (channel.agreed) return channel.to
  if (channelConfirmed && channel.candidate) return channel.candidate
  return refuse(channel.reason, channel.reason === 'customer_email_missing' || !channel.candidate
    ? 'Kunden saknar e-postadress. Skicka beskedet per brev och registrera utskicket.'
    : 'Kunden har inte valt e-post i avtalet. Bekräfta att kunden har avtalat e-post, eller skicka per brev.')
}

async function requireSendable(deps: ContractNoticeStaffDeps, companyId: string, kind: ContractNoticeKind,
  row: Parameters<typeof followOnTextsHaveMarketing>[0], usesFollowOn: boolean) {
  const template = checkNoticeTemplate(kind, await deps.loadTemplate(companyId, kind))
  if (!template.ok) refuse('template_not_sendable', `Mejlmallen kan inte användas: ${noticeReasonText(template.reasons)}.`)
  if (usesFollowOn && followOnTextsHaveMarketing(row)) refuse('follow_on_marketing', 'Texten om produkten efter slutet innehåller marknadsföring. Ändra den i inställningarna.')
  if (!await deps.senderVerified(companyId)) {
    refuse('verified_sender_required', 'Väntar på verifierad avsändare: bolagets domän måste vara verifierad innan beskedet kan mejlas. Skicka per brev eller verifiera domänen.')
  }
}

export type StaffSendResult = { status: 'sent'; logId: string } | { status: 'held' }

export async function sendContractNoticeNow(input: {
  companyId: string
  contractId: string
  kind: ContractNoticeKind
  actorUserId: string
  today: string
  channelConfirmed?: boolean
  renewalTermConfirmed?: boolean
}, deps: ContractNoticeStaffDeps = defaultContractNoticeStaffDeps): Promise<StaffSendResult> {
  const today = strictIsoDate(input.today, 'today')
  if (!RENEWING_NOTICE_KINDS.includes(input.kind)) refuse('kind_invalid', 'Välj ett besked för ett avtal som förlängs.')
  const rows = await deps.listDue({ today, limit: 10, companyId: input.companyId, contractId: input.contractId, includeEarly: true })
  const row = rows.find((candidate) => candidate.kind === input.kind && candidate.contract_id === input.contractId)
  if (!row) refuse('not_due', 'Beskedet kan inte skickas nu: det är redan skickat, avbrutet eller utanför tidsfönstret.')
  const due = row as NonNullable<typeof row>
  const contact = await deps.readContact(input.companyId)
  await lockChosenRenewalPrice(deps, due, today, input.actorUserId)
  const renewalPrice = await loadLockedRenewalPrice(deps.loadRenewalPrice, due)
  const facts = buildContractNoticeFacts({ row: due, kind: due.kind, contact, renewalTermConfirmed: input.renewalTermConfirmed === true, renewalPrice,
    agreement: await deps.loadAgreement(due) })
  if (!facts.ok) refuse('facts_missing', `Beskedet kan inte skickas: ${noticeReasonText(facts.reasons)}.`)
  const ready = facts as Extract<typeof facts, { ok: true }>
  const to = recipient(due, input.channelConfirmed === true)
  await requireSendable(deps, input.companyId, due.kind, due, ready.facts.priceModel === 'follow_on')
  if (renewalPrice && marketingFindings(`${renewalPrice.productLabel} ${renewalPrice.changeReason ?? ''}`).length > 0) {
    refuse('renewal_price_marketing', 'Produktnamnet eller skälet till prisändringen innehåller marknadsföring. Beskedet får bara innehålla information.')
  }
  const outcome = await deps.sendNotice({
    companyId: due.company_id, customerId: due.customer_id, contractId: due.contract_id, kind: due.kind, termEndOn: due.term_end_on,
    to, variables: ready.facts.variables, actorUserId: input.actorUserId,
    metadata: { channel_confirmed_by_staff: input.channelConfirmed === true && !agreedEmailChannel(due).agreed },
  })
  const scope = { companyId: due.company_id, customerId: due.customer_id, contractId: due.contract_id, kind: due.kind, termEndOn: due.term_end_on, dueBy: due.due_by }
  if (outcome.outcome === 'held') {
    await deps.recordNotice({ ...scope, status: 'held_unverified_sender', heldReason: 'verified_sender_required', actorUserId: input.actorUserId, details: { reasons: ['verified_sender_required'] } })
    return { status: 'held' }
  }
  if (outcome.outcome !== 'sent') {
    return refuse(outcome.outcome === 'skipped' ? 'email_event_disabled' : 'email_send_failed', outcome.outcome === 'skipped'
      ? 'Bolaget har stängt av det här utskicket under Mejlinställningar.'
      : 'Mejlet kunde inte skickas. Se kundens utskick och försök igen, eller skicka per brev.')
  }
  const sent = outcome as Extract<typeof outcome, { outcome: 'sent' }>
  await deps.recordNotice({
    ...scope, status: 'sent', channel: 'email', communicationLogId: sent.logId, actorUserId: input.actorUserId,
    details: {
      reasons: [], price_model: ready.facts.priceModel, sent_by_staff: true,
      channel_evidence: agreedEmailChannel(due).agreed ? 'price_snapshot.invoice_delivery_method=email' : 'staff_confirmed',
      renewal_term_confirmed_by_staff: input.renewalTermConfirmed === true,
      ...statedRenewalPrice(renewalPrice),
    },
  })
  if (due.operator_task_id) await deps.closeTask(input.companyId, due.operator_task_id, input.actorUserId)
  return { status: 'sent', logId: sent.logId }
}

function alreadyNotified(source: ContractNoticeSourceWithHistory, endsOn: string): boolean {
  return source.notices.some((notice) => notice.kind === 'fixed_term_end_notice' && notice.status === 'sent') ||
    source.end_notice_records.some((record) => record.contract_ends_on === endsOn && (record.channel === 'email' || record.channel === 'post'))
}

type FixedTermContext = { task: StaffTaskRow; source: ContractNoticeSourceWithHistory; endsOn: string; dueBy: string }

async function fixedTermContext(deps: ContractNoticeStaffDeps, companyId: string, taskId: string, today: string): Promise<FixedTermContext> {
  const task = await deps.loadTask(companyId, taskId)
  if (!task || task.task_type !== CONTRACT_END_NOTICE_TASK_TYPE) refuse('task_not_found', 'Uppgiften finns inte i valt bolag.')
  const found = task as StaffTaskRow
  if (!OPEN_TASK.includes(found.status)) refuse('task_closed', 'Uppgiften är redan avslutad.')
  const contractId = typeof found.metadata?.contract_id === 'string' ? found.metadata.contract_id : ''
  const endsOn = typeof found.metadata?.contract_ends_on === 'string' ? found.metadata.contract_ends_on : ''
  if (!contractId || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) refuse('task_invalid', 'Uppgiften saknar avtal eller slutdatum.')
  const source = await deps.getSource(companyId, contractId)
  if (!source || source.customer_id !== found.customer_id) refuse('contract_not_found', 'Avtalet finns inte i valt bolag.')
  const contract = source as ContractNoticeSourceWithHistory
  if (contract.source !== 'fixed_term' || contract.term_end_on !== endsOn) {
    refuse('term_end_moved', 'Avtalets slutdatum har ändrats sedan uppgiften skapades. Kontrollera avtalet.')
  }
  if (!['signed', 'active'].includes(contract.status) || contract.termination_notice_date) {
    refuse('contract_not_active', 'Avtalet är uppsagt eller inte aktivt; inget besked behövs.')
  }
  if (alreadyNotified(contract, endsOn)) refuse('already_sent', 'Beskedet är redan skickat för det här avtalet och slutdatumet.')
  if (today < addCalendarDays(endsOn, -90)) refuse('too_early', `Beskedet får skickas tidigast ${addCalendarDays(endsOn, -90)} (90 dagar före avtalets slut).`)
  if (today > endsOn) refuse('contract_ended', 'Avtalet har redan löpt ut.')
  return { task: found, source: contract, endsOn, dueBy: addCalendarDays(endsOn, -60) }
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? '')
  return (error as { code?: string } | null)?.code === '23505' || /duplicate key|unique constraint/i.test(message)
}

/**
 * The 11 § record of a fixed-term dispatch, linked to main's task. Main's producer writes its
 * own handoff record the day it creates the task, and the record identity is one per contract
 * and day; on that day the record is written by the next run instead (legal_record_pending).
 */
async function recordFixedTermDispatch(deps: ContractNoticeStaffDeps, context: FixedTermContext, input: {
  companyId: string; today: string; actorUserId: string; channel: 'email' | 'post'; logId: string | null; postedOn?: string
}): Promise<{ legalRecordId: string | null }> {
  const scope = {
    companyId: input.companyId, customerId: context.source.customer_id, contractId: context.source.contract_id,
    kind: 'fixed_term_end_notice' as const, termEndOn: context.endsOn, dueBy: context.dueBy,
  }
  await deps.recordNotice({
    ...scope, status: 'sent', channel: input.channel, communicationLogId: input.logId, operatorTaskId: context.task.id,
    actorUserId: input.actorUserId, details: { legal_record_pending: true, sent_late: input.today > context.dueBy, ...(input.postedOn ? { posted_on: input.postedOn } : {}) },
  })
  let legalRecordId: string | null = null
  try {
    legalRecordId = await deps.recordLegalEvent({
      companyId: input.companyId, kind: 'contract_end_notice', customerId: context.source.customer_id, contractId: context.source.contract_id,
      occurredOn: input.today, dueBy: context.dueBy,
      details: { contractEndsOn: context.endsOn, channel: input.channel, noticeReference: context.task.id }, actorUserId: input.actorUserId,
    })
  } catch (error) {
    // The notice is sent and recorded as pending; the next run writes the record.
    if (!isUniqueViolation(error)) {
      console.error('[contract-renewal-notices] legal record deferred', {
        companyId: input.companyId, contractId: context.source.contract_id, error: error instanceof Error ? error.message : 'unknown',
      })
    }
  }
  if (legalRecordId) {
    await deps.recordNotice({ ...scope, status: 'sent', channel: input.channel, communicationLogId: input.logId,
      details: { legal_record_pending: false, legal_record_id: legalRecordId, legal_record_on: input.today } })
  }
  await deps.closeTask(input.companyId, context.task.id, input.actorUserId)
  return { legalRecordId }
}

export async function sendFixedTermEndNoticeFromTask(input: {
  companyId: string
  taskId: string
  actorUserId: string
  today: string
  channelConfirmed?: boolean
}, deps: ContractNoticeStaffDeps = defaultContractNoticeStaffDeps): Promise<StaffSendResult & { legalRecordId?: string | null }> {
  const today = strictIsoDate(input.today, 'today')
  const context = await fixedTermContext(deps, input.companyId, input.taskId, today)
  const contact = await deps.readContact(input.companyId)
  const facts = buildContractNoticeFacts({ row: context.source, kind: 'fixed_term_end_notice', contact, agreement: await deps.loadAgreement(context.source) })
  if (!facts.ok) refuse('facts_missing', `Beskedet kan inte skickas: ${noticeReasonText(facts.reasons)}.`)
  const ready = facts as Extract<typeof facts, { ok: true }>
  const to = recipient(context.source, input.channelConfirmed === true)
  await requireSendable(deps, input.companyId, 'fixed_term_end_notice', context.source, true)
  const outcome = await deps.sendNotice({
    companyId: input.companyId, customerId: context.source.customer_id, contractId: context.source.contract_id,
    kind: 'fixed_term_end_notice', termEndOn: context.endsOn, to, variables: ready.facts.variables, actorUserId: input.actorUserId,
    metadata: { operator_task_id: context.task.id, channel_confirmed_by_staff: input.channelConfirmed === true && !agreedEmailChannel(context.source).agreed },
  })
  if (outcome.outcome === 'held') {
    await deps.recordNotice({
      companyId: input.companyId, customerId: context.source.customer_id, contractId: context.source.contract_id, kind: 'fixed_term_end_notice',
      termEndOn: context.endsOn, dueBy: context.dueBy, status: 'held_unverified_sender', heldReason: 'verified_sender_required',
      operatorTaskId: context.task.id, actorUserId: input.actorUserId, details: { reasons: ['verified_sender_required'] },
    })
    return { status: 'held' }
  }
  if (outcome.outcome !== 'sent') {
    return refuse(outcome.outcome === 'skipped' ? 'email_event_disabled' : 'email_send_failed', outcome.outcome === 'skipped'
      ? 'Bolaget har stängt av utskicket "Information inför avtalets slut" under Mejlinställningar.'
      : 'Mejlet kunde inte skickas. Se kundens utskick och försök igen, eller skicka per brev.')
  }
  const sent = outcome as Extract<typeof outcome, { outcome: 'sent' }>
  const { legalRecordId } = await recordFixedTermDispatch(deps, context, { companyId: input.companyId, today, actorUserId: input.actorUserId, channel: 'email', logId: sent.logId })
  return { status: 'sent', logId: sent.logId, legalRecordId }
}

/** Staff posted the notice. For a fixed-term contract, give the task; otherwise the contract and kind. */
export async function registerContractNoticeSentByPost(input: {
  companyId: string
  actorUserId: string
  today: string
  postedOn: string
  taskId?: string | null
  contractId?: string | null
  kind?: ContractNoticeKind | null
  /** Staff's answer whether the letter stated the locked price after the binding period; required when that matters. */
  statesRenewalPrice?: boolean | null
}, deps: ContractNoticeStaffDeps = defaultContractNoticeStaffDeps): Promise<void> {
  const today = strictIsoDate(input.today, 'today')
  const postedOn = strictIsoDate(input.postedOn, 'postedOn')
  if (postedOn > today || postedOn < addCalendarDays(today, -14)) refuse('posted_on_invalid', 'Ange dagen brevet skickades (högst 14 dagar bakåt).')
  if (input.taskId) {
    const context = await fixedTermContext(deps, input.companyId, input.taskId, today)
    await recordFixedTermDispatch(deps, context, { companyId: input.companyId, today, actorUserId: input.actorUserId, channel: 'post', logId: null, postedOn })
    return
  }
  const kind = input.kind ?? null
  if (!input.contractId || !kind || !RENEWING_NOTICE_KINDS.includes(kind)) refuse('kind_invalid', 'Välj avtal och besked.')
  const source = await deps.getSource(input.companyId, input.contractId as string)
  if (!source || source.source !== 'renewing') refuse('contract_not_found', 'Avtalet finns inte i valt bolag eller förlängs inte automatiskt.')
  const contract = source as ContractNoticeSourceWithHistory
  const notice = contract.notices.find((candidate) => candidate.kind === kind)
  if (notice?.status === 'sent') refuse('already_sent', 'Beskedet är redan registrerat som skickat.')
  const dueBy = notice?.due_by ?? (kind === 'binding_end_notice' ? renewalNoticeLastDay(contract.term_end_on)
    : kind === 'renewal_confirmation' ? addCalendarDays(contract.term_end_on, 30) : addCalendarDays(contract.term_end_on, -1))
  // Only a price the customer was told may be billed, and a sent row is never changed again: staff
  // must say whether the letter stated the locked price. A letter posted before the lock cannot have.
  let renewalPrice: LockedRenewalPrice | null = null
  if (kind === 'binding_end_notice' && usesRenewalPrice(contract)) {
    if (typeof input.statesRenewalPrice !== 'boolean') refuse('renewal_price_answer_required', 'Ange om brevet innehöll det låsta priset efter bindningstiden.')
    if (input.statesRenewalPrice) {
      const decision = deps.loadRenewalPrice ? await deps.loadRenewalPrice(contract.company_id, contract.contract_id) : null
      renewalPrice = decision?.locked_on && decision.locked_on <= postedOn
        ? await loadLockedRenewalPrice(async () => decision, { ...contract, kind }) : null
      if (!renewalPrice) refuse('renewal_price_not_locked', 'Det fanns inget låst pris den dag brevet skickades. Kontrollera datumet och priset under Priser efter bindningstiden.')
    }
  }
  await deps.recordNotice({
    companyId: input.companyId, customerId: contract.customer_id, contractId: contract.contract_id, kind: kind as ContractNoticeKind,
    termEndOn: contract.term_end_on, dueBy, status: 'sent', channel: 'post', actorUserId: input.actorUserId,
    details: {
      posted_on: postedOn, reasons: [], ...statedRenewalPrice(renewalPrice),
      ...(kind === 'binding_end_notice'
        ? { posted_outside_window: postedOn < renewalNoticeFirstDay(contract.term_end_on) || postedOn > renewalNoticeLastDay(contract.term_end_on) }
        : {}),
    },
  })
  if (notice?.operator_task_id) await deps.closeTask(input.companyId, notice.operator_task_id, input.actorUserId)
}
