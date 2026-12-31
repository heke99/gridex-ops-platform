import { createHash } from 'node:crypto'
import { e73RequestAllowed } from '../e73Timing'
import { e73InternSvarsfrist } from '../../ediel/sla/bevakning'
import { toInstant } from '../../ediel/rules/tid'
import { beraknaFrist } from '../../ediel/rules/utvarderare/frist'
import { isValidSwedishFacilityId } from '../../identity/swedish'
import { instantMicros } from '../../time/instantMicros'

type Scope = { environment: 'production' | 'test'; companyId: string; gridOwnerId: string }
type Question = Scope & {
  direction: 'consumption' | 'production'
  meteringPointId: string; supplyPeriodId: string; resolution: 'hour' | 'quarter_hour'
  contractId: string; contractVersion: string; signedVersion: string; customerId: string; facilityId: string; periodStart: string; periodEnd: string }
type Channel = 'e73' | 'email'
type Step = Channel | 'reminder'
type Authority = Scope & { verified: boolean }
type Agreement = Authority & ({ status: 'none' } | {
  status: 'active'; agreementId: string; validFrom: string; validToExclusive: string | null
})
type Approval = Pick<Scope, 'companyId' | 'environment'> & {
  channel: Channel; decisionId: string; verified: boolean
} & ({ kind: 'first'; operationKey: string; bindingSha256: string } | { kind: 'established'; firstReceiptId: string })
type Receipt = { operationKey: string; bindingSha256: string } & (
  | { status: 'reserved' | 'uncertain'; step: Step }
  | ({ status: 'sent'; sentAt: string; receiptId: string } & (
    | { step: 'e73'; agreementId: string; agreedReplyDeadline: string | null }
    | { step: 'email' | 'reminder'; recipient: string }
  ))
)
type Reply = { verified: boolean; receiptId: string; receivedAt: string; kind: 'E16' | 'rejected' | 'other' }

/** Serverns samlade, låsta underlag. Saknat avtal kräver en uttrycklig kontrollerad träff på "none".
 * Historik omfattar även äldre köer. Ett ärende per anläggning och period, oavsett nya försök.
 * Delvis svar kräver ny bedömning av de återstående delperioderna innan fler kontakter. */
export type MissingValuesEscalation = Question & {
  now: string
  companyName: string
  missing: 'consumption' | 'production' | 'none' | 'partial'
  authorized: boolean
  ownerDeadline: { bindingSha256: string; caseNumber: string; verified: boolean; at: string } | null
  agreement: Agreement | null
  e73Allowed: boolean
  contact: (Authority & { email: string }) | null
  approvals: readonly Approval[]
  history: {
    complete: boolean
    pins: readonly InquiryBinding[]
    legacyClear: boolean
    caseNumber: string
    receipts: readonly Receipt[]
    e73Reply: Reply | null
    emailReply: 'none' | 'auto_reply' | 'review'
    taskExists: boolean
  }
}

type Operation = { caseNumber: string; operationKey: string }
export type MissingValuesPlan =
  | { action: 'wait' | 'review'; reason: string }
  | (Operation & { action: 'task' })
  | (Operation & { action: 'approval_required'; channel: Channel })
  | (Operation & { action: 'propose_e73'; decisionId: string; agreementId: string })
  | (Operation & {
      action: 'draft_email' | 'draft_reminder'; decisionId: string; to: string
      subject: string; body: string; replyToReceiptId: string | null
      reason: 'no_agreement' | 'E16' | 'rejected' | 'agreed_timeout' | 'internal_follow_up' | 'reminder'
    })

function time(value: string) {
  toInstant(value)
  const micros = instantMicros(value)
  if (micros === null) throw new Error('invalid_instant')
  return micros
}

function present(value: string) {
  return typeof value === 'string' && value.length > 0 && value === value.trim()
}

/** Lock on the physical service and direction, before looking up current data or the first receipt.
 * It survives a change of customer, point UUID, supplier agreement or billing-month overlap.
 * An existing record, including a closed one, cannot be relabelled to a different contract. */
export type InquiryBinding = {
  scopeKey: string
  caseNumber: string
  bindingSha256: string
  startMicros: string
  endMicros: string
}
const key = (domain: string, values: readonly string[]) =>
  createHash('sha256').update(JSON.stringify([domain, ...values])).digest('hex')

function validId(value:string) {
  return present(value) && value.length<=128 && !/[\x00-\x1f\x7f]/.test(value)
}

export function missingValuesBinding(q: Question): InquiryBinding {
  const versions = [q.meteringPointId,q.supplyPeriodId,q.contractId,q.contractVersion,q.signedVersion]
  if (!['production','test'].includes(q.environment) || !['consumption','production'].includes(q.direction) ||
      !['hour','quarter_hour'].includes(q.resolution) ||
      ![q.companyId,q.gridOwnerId,q.customerId,...versions].every(validId) ||
      typeof q.facilityId!=='string' || !/^\d{18}$/.test(q.facilityId) ||
      !isValidSwedishFacilityId(q.facilityId) ||
      typeof q.periodStart !== 'string' || typeof q.periodEnd !== 'string') throw Error('missing_values_identity_invalid')
  const start = time(q.periodStart), end = time(q.periodEnd)
  if (start >= end) throw Error('missing_values_period_invalid')
  const startMicros = String(start), endMicros = String(end)
  const scopeKey = key('missing-values/scope/2',[q.environment,q.companyId,q.facilityId,q.direction])
  const digest = key('missing-values/case/2',[scopeKey,q.gridOwnerId,q.customerId,startMicros,endMicros])
  const caseNumber = 'GX-MV-' + digest.slice(0, 32).replace(/\d/g, digit => 'ghijklmnop'[Number(digit)]).toUpperCase()
  const bindingSha256 = key('missing-values/basis/2',[digest,...versions,q.resolution])
  return {scopeKey,caseNumber,bindingSha256,startMicros,endMicros}
}
export function missingValuesCaseNumber(q: Question): string {
  return missingValuesBinding(q).caseNumber
}

// Snapshot supplied by the internal server *under the same scope lock*. Include the current
// immutable pin even for a first preview. Search overlaps, not just this exact case number,
// latest contract or open jobs. A missing legacy direction must hold both directions.
function exactPin(current: InquiryBinding, history: MissingValuesEscalation['history']) {
  if (history.legacyClear!==true || !Array.isArray(history.pins) || history.pins.length!==1) return false
  const p = history.pins[0]
  return !!p && p.scopeKey===current.scopeKey && p.caseNumber===current.caseNumber &&
    p.startMicros===current.startMicros && p.endMicros===current.endMicros &&
    p.bindingSha256===current.bindingSha256
}

function trusted(q: Question, evidence: Authority | null) {
  return evidence?.verified === true && evidence.companyId === q.companyId &&
    evidence.gridOwnerId === q.gridOwnerId && evidence.environment === q.environment
}

function contactFor(q: MissingValuesEscalation) {
  const email = q.contact?.email
  if (!trusted(q, q.contact) || !email || email.length > 254 || email.split('@')[0].length > 64 ||
    !/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email) ||
    email.replace(/\D/g, '').length >= 10) return null
  return email
}

function wait(reason: string) { return { action: 'wait', reason } as const }
function review(reason: string) { return { action: 'review', reason } as const }

/** Inga utskick. Lagringen måste reservera operationKey unikt under lås och ompröva
 * underlaget samt ordinarie behörighets-, rutt- och transportspärrar före utförande. */
export function planMissingValuesEscalation(q: MissingValuesEscalation): MissingValuesPlan {
  try {
    return plan(q)
  } catch {
    return review('invalid_data_or_unavailable_rule')
  }
}

function plan(q: MissingValuesEscalation): MissingValuesPlan {
  const { history, agreement, ownerDeadline } = q
  if (q.missing === 'none') return wait('resolved')
  if (q.missing !== 'consumption' && q.missing !== 'production') return review('check_remaining_intervals')
  if (q.authorized !== true || ![q.companyId, q.gridOwnerId, q.customerId].every(present) ||
    !['production', 'test'].includes(q.environment) || !/^\d{18}$/.test(q.facilityId) ||
    !isValidSwedishFacilityId(q.facilityId)) return review('scope')

  const now = time(q.now)
  const basis = missingValuesBinding(q)
  if (q.direction !== q.missing || !exactPin(basis, history)) return review('check_original_request')
  const {caseNumber,bindingSha256} = basis
  const operation = (step: Step | 'task') => ({ caseNumber, operationKey: caseNumber + '/' + step })
  if (!ownerDeadline || ownerDeadline.bindingSha256 !== bindingSha256 || ownerDeadline.verified !== true || ownerDeadline.caseNumber !== caseNumber ||
    time(q.periodStart) >= time(q.periodEnd) || time(ownerDeadline.at) < time(q.periodEnd)) return review('deadline')
  if (now <= time(ownerDeadline.at)) return wait('grid_owner_deadline')
  if (history.complete !== true || history.caseNumber !== caseNumber || !Array.isArray(history.receipts) ||
    typeof history.taskExists !== 'boolean') return review('history')
  if (history.taskExists) return wait('existing_task')
  if (!['none', 'auto_reply'].includes(history.emailReply)) return review('check_reply')

  const seen = new Set<string>()
  for (const receipt of history.receipts) {
    if (!['e73', 'email', 'reminder'].includes(receipt.step) || seen.has(receipt.step) ||
      receipt.bindingSha256 !== bindingSha256 || receipt.operationKey !== operation(receipt.step).operationKey) return review('history')
    seen.add(receipt.step)
    if (receipt.status === 'reserved') return wait('already_reserved')
    if (receipt.status !== 'sent' || !present(receipt.receiptId) || time(receipt.sentAt) > now ||
      time(receipt.sentAt) <= time(ownerDeadline.at)) return review('unconfirmed_or_invalid_receipt')
  }
  const sent = history.receipts.filter(r => r.status === 'sent')
  if (new Set(sent.map(r => r.receiptId)).size !== sent.length) return review('history')
  const e73 = sent.find(r => r.step === 'e73')
  const email = sent.find(r => r.step === 'email')
  const reminder = sent.find(r => r.step === 'reminder')
  const reply = history.e73Reply
  if (reply !== null && (!e73 || reply.verified !== true || reply.receiptId !== e73.receiptId ||
    time(reply.receivedAt) < time(e73.sentAt) || time(reply.receivedAt) > now ||
    (reply.kind !== 'E16' && reply.kind !== 'rejected'))) return review('check_e73_reply')
  if (e73 && (!present(e73.agreementId) || !e73RequestAllowed(q.periodEnd, toInstant(e73.sentAt)) ||
    (email && time(email.sentAt) < time(e73.sentAt)))) return review('history')
  if (!email && (reminder || history.emailReply !== 'none')) return review('history')

  let step: Step = 'email'
  let reason: Extract<MissingValuesPlan, { to: string }>['reason'] = 'no_agreement'
  if (email) {
    const due = beraknaFrist(email.sentAt, 5, 'arbetsdagar', 'sfs1930_173').epochMs
    if (reminder) {
      if (reminder.recipient !== email.recipient || toInstant(reminder.sentAt).getTime() <= due) return review('history')
      return { action: 'task', ...operation('task') }
    }
    if (toInstant(q.now).getTime() <= due) return wait('five_business_days')
    reason = 'reminder'
    step = 'reminder'
  } else if (e73) {
    if (reply && (reply.kind === 'E16' || reply.kind === 'rejected')) reason = reply.kind
    else if (e73.agreedReplyDeadline !== null) {
      const due = time(e73.agreedReplyDeadline)
      if (due <= time(e73.sentAt)) return review('agreement_deadline')
      if (now <= due) return wait('agreed_reply_deadline')
      reason = 'agreed_timeout'
    } else {
      // E40 ger en intern bevakning. Inget regelbrott och ingen Ediel-kvittens.
      const result = e73InternSvarsfrist({ sentAt: e73.sentAt, kontrolleradAt: q.now })
      if (result.utfall.status === 'pending') return wait('internal_follow_up')
      if (result.utfall.status !== 'fail') return review('check_e73_reply')
      reason = 'internal_follow_up'
    }
  } else {
    if (!agreement || !trusted(q, agreement)) return review('agreement')
    if (agreement.status === 'active') {
      if (!present(agreement.agreementId) || time(agreement.validFrom) > now ||
        (agreement.validToExclusive !== null && time(agreement.validToExclusive) <= now)) return review('agreement')
      if (!e73RequestAllowed(q.periodEnd, toInstant(q.now))) return wait('e73_timing')
      if (q.e73Allowed !== true) return review('e73_not_permitted')
      step = 'e73'
    } else if (agreement.status !== 'none') return review('agreement')
  }

  const channel = step === 'e73' ? 'e73' : 'email'
  const op = operation(step)
  const decisions = q.approvals.filter(a => a.companyId === q.companyId && a.environment === q.environment &&
    a.channel === channel && a.verified === true && present(a.decisionId) &&
    ((a.kind === 'first' && a.bindingSha256 === bindingSha256 && a.operationKey === op.operationKey && step !== 'reminder') ||
      (a.kind === 'established' && present(a.firstReceiptId))))
  if (decisions.length > 1) return review('ambiguous_decision')
  const decisionId = decisions[0]?.decisionId
  if (step === 'e73') {
    if (agreement?.status !== 'active') return review('agreement')
    return decisionId ? { action: 'propose_e73', ...op, decisionId, agreementId: agreement.agreementId }
      : { action: 'approval_required', ...op, channel }
  }

  const to = contactFor(q)
  if (!to || (email && email.recipient !== to)) return review('contact')
  if (!present(q.companyName) || !/^[\p{L}\p{M}0-9 &.,()'’-]{1,140}$/u.test(q.companyName) ||
    q.companyName.replace(/\D/g, '').length >= 10) return review('company_name')
  if (!decisionId) return { action: 'approval_required', ...op, channel }
  const subject = (email ? 'Påminnelse om saknade mätvärden ' : 'Saknade mätvärden ') + caseNumber
  const body = [
    subject,
    'Bolag: ' + q.companyName,
    'Anläggnings-id: ' + q.facilityId,
    'Period: från och med ' + q.periodStart + ' fram till men inte med ' + q.periodEnd + '.',
    'Saknas: ' + (q.missing === 'consumption' ? 'mätvärden för förbrukning.' : 'mätvärden för produktion.'),
    'Skicka i första hand om mätvärdena via Ediel. Om det inte går, svara i den här tråden med Excel eller CSV.',
    'Ange ärendenummer ' + caseNumber + ' i svaret. Skicka inga personnummer.',
  ].join('\n')
  return { action: email ? 'draft_reminder' : 'draft_email', ...op, decisionId, reason, to, subject, body,
    replyToReceiptId: email?.receiptId ?? null }
}
