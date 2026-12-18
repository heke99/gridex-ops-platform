import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import type { EdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import { kvittensPatalUtfall } from './bevakning'
import { evaluateProdatTransactionReason } from '@/lib/ediel/prodat/prodatTransactionReason'
import { parseEdifactMessageFacts } from '@/lib/ediel/core/edifactSegments'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna } from '@/lib/ediel/core/una'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { prodatReferenceEntries } from '@/lib/ediel/prodat/prodatReferenceFields'
import { readProdatParty } from '@/lib/ediel/prodat/prodatPartyFields'
import { instantMicros } from '@/lib/billing/underlayIntervals'
import { z01ResponseMinutesAt } from '@/lib/ediel/rulebook/ackDeadlineProjection'
import { resolveCanonicalProdatRuntimeProfile } from '@/lib/ediel/rulebook/prodatRuntimeProfileRegistry'
import { instant } from '@/lib/ediel/rules/tid'
export function preserveFraction(due: Date, anchor: string) {
  const tail = /\.(\d{4,6})(?:Z|[+-]\d\d:\d\d)$/.exec(anchor)?.[1].slice(3) ?? ''
  return due.toISOString().replace(/Z$/, tail + 'Z')
}

type Scope = {
  company: string, environment: 'test' | 'production', original: string, transaction: string,
  principal: string, counterparty: string
}
export type AckObservation = { scope: Scope, at: string, verified: boolean }
const keys = ['company', 'environment', 'original', 'transaction', 'principal', 'counterparty'] as const
function bound(scope: Scope, x: AckObservation) {
  return x.verified === true && ['test', 'production'].includes(scope.environment)
    && keys.every(k => typeof scope[k] === 'string' && scope[k].trim() && scope[k] === x.scope?.[k])
}
const unknown = { status: 'unknown', dueAt: null } as const

// Single-transaction adapter. Transport UNB identities cannot substitute
// for the legal sender FR and recipient DO in the verified original.
export function matchesZ01Original(raw: string | null, scope: Scope, subtype: string) {
  if (!raw) return false
  try {
    const { messageCode, messageType, segments } = parseEdifactMessageFacts(raw)
    const una = parseUna(raw)
    if (messageType !== 'PRODAT' || messageCode !== 'Z01' ||
      ['UNB', 'UNH', 'BGM', 'LIN', 'UNT', 'UNZ'].some(tag => segments.filter(s => s.tag === tag).length !== 1)) return false
    const party = (role: 'FR' | 'DO', id: string) => {
      const match = readProdatParty(role, segments, una)
      return match.identityValid && match.id === id &&
        segments.filter(s => s.tag === 'NAD' && segmentComposite(s, 1, una)[0] === role).length === 1
    }
    const refs = prodatReferenceEntries(segments, una).filter(r => r.qualifier === 'LI')
    if (evaluateProdatTransactionReason({ rawSegments: segments.map(s => s.raw), una }).issues.length) return false
    const reasons = prodatCharacteristicValues('223', segments, una)
    return refs.length === 1 && refs[0].value === scope.transaction &&
      party('FR', scope.counterparty) && party('DO', scope.principal) && reasons.length === 1 &&
      resolveCanonicalProdatRuntimeProfile({ code: 'Z01', subtypeOrReasonCode: reasons[0] })?.subtype === subtype
  } catch {
    return false
  }
}

// KQ17 records a discrepancy. It neither resets a timer nor chooses a new K02.
export function compareExchangeReceipt(input: {
  scope: Scope, receipt: AckObservation | null, exchangeLog?: AckObservation, checkedAt: string
}) {
  const { scope, receipt, exchangeLog, checkedAt } = input
  if (!receipt || !exchangeLog || !bound(scope, receipt) || !bound(scope, exchangeLog)) return null
  try {
    const times = [exchangeLog.at, receipt.at, checkedAt].map(value => {
      instant(value)
      return instantMicros(value)
    })
    const [log, received, checked] = times
    if (log == null || received == null || checked == null || log > checked || received > checked) return null
    return { loggedAt: exchangeLog.at, k02: receipt.at, differs: log !== received }
  } catch { return null }
}

// KQ6. Use only a verified recipient observation and an actual, qualified
// business send for the same transaction. The SMTP watch remains independent.
export function reviewZ01(input: {
  scope: Scope, subtype: string, receipt: AckObservation | null, checkedAt: string,
  sent: (AckObservation & { code: string, negativeErrorVerified?: boolean }) | null
} | null) {
  if (!input?.receipt) return unknown
  const { scope, receipt, checkedAt, sent, subtype } = input
  if (!bound(scope, receipt) || !['L', 'LK'].includes(subtype)) return unknown
  const expected = resolveCanonicalProdatRuntimeProfile({ code: 'Z01', subtypeOrReasonCode: subtype })?.businessResponse
  if (!expected) return unknown
  try {
    const start = instant(receipt.at).epochMs
    instant(checkedAt)
    const received = instantMicros(receipt.at)
    const checked = instantMicros(checkedAt)
    if (received === null || checked === null || checked < received) return unknown
    const minutes = z01ResponseMinutesAt(new Date(start))
    const limit = received + BigInt(minutes) * BigInt(60_000_000)
    const dueAt = preserveFraction(new Date(start + minutes * 60_000), receipt.at)
    if (!sent) return { expected, dueAt, status: checked > limit ? 'overdue' : 'pending' }
    if (!bound(scope, sent) || (sent.code !== expected && !(sent.code === 'APERAK' && sent.negativeErrorVerified === true))) {
      return { expected, dueAt, status: 'unknown' }
    }
    instant(sent.at)
    const actual = instantMicros(sent.at)
    if (actual === null || actual < received || actual > checked) return { expected, dueAt, status: 'unknown' }
    return { expected, dueAt, status: actual <= limit ? 'on_time' : 'late' }
  } catch {
    return unknown
  }
}

// KQ5 is the sender's internal watch. A business response or DSN cannot close it.
export function senderFollowUp(d: EdielProcessNextAction, checkedAt: string) {
  const pending = d.waitingFor.filter(code => code === 'CONTRL' || code === 'APERAK')
  if (!d.allowedActions.includes('read_source') || d.cause === 'source_context_held') return null
  const basis = d.timeBasis
  const sentAt = basis.anchor === 'z09_validity_day' ? basis.actualAcceptedAt : basis.anchorAt
  const uncertain = { state: 'uncertain' as const, automaticResend: false }
  // The rejection projection can omit a still pending CONTRL.
  if (!pending.length) return d.blockers?.includes('application_response_rejected') &&
    basis.technicalDueAt ? uncertain : null
  if (!sentAt || basis.remoteReceiptKnown !== false) return uncertain
  try {
    const start = instant(sentAt).epochMs
    instant(checkedAt)
    const now = instantMicros(checkedAt)
    const sent = instantMicros(sentAt)
    if (now === null || sent === null || now < sent) return uncertain
    const due = addEdielAckDeadline(new Date(start))
    const limit = sent + BigInt(due.getTime() - start) * BigInt(1000)
    if (pending.includes('CONTRL') && (!basis.technicalDueAt || instantMicros(basis.technicalDueAt) !== limit)) return uncertain
    const dueAt = preserveFraction(due, sentAt)
    const info = { pending, sentAt, dueAt, checkedAt, automaticResend: false, contactAt: null }
    const warning = sent + BigInt(25 * 60_000_000)
    // The existing source projection serializes to milliseconds. At the exact
    // displayed boundary it cannot rule out a later instant in that millisecond.
    if (/\.\d{3}Z$/.test(sentAt) && [warning, limit].some(t => now >= t && now < t + BigInt(1000))) return uncertain
    if (now < limit) {
      // E44 / KQ5. The warning never extends the original deadline.
      return now >= warning ? { ...info, state: 'warning' as const } : null
    }
    // KQ13 is a separate internal estimate. No contact history or agreement
    // is inferred from this projection, even after three working days.
    const estimate = kvittensPatalUtfall({ kvittensFristAt: dueAt, kontrolleradAt: checkedAt })
    return { ...info, state: 'follow_up' as const, contactEstimate: estimate?.utfall.detalj?.fristTill ?? null }
  } catch {
    return uncertain
  }
}

export function exceptionalContact(input: {
  scope: Scope, trigger: 'later_error' | 'cannot_send_in_time', finding: AckObservation
}) {
  if (!bound(input.scope, input.finding) || !['later_error', 'cannot_send_in_time'].includes(input.trigger)) return null
  try { instant(input.finding.at) } catch { return null }
  const later = input.trigger === 'later_error'
  return { rule: later ? 'KQ14' : 'KQ15', scope: { ...input.scope }, raisedAt: input.finding.at,
    separateContact: true, replaceAck: false, authorizeSend: false, useOtherChannel: !later,
    reviewCancellation: later, preserveOriginalDeadline: true }
}

// KQ16: the caller has checked applicability and the actual expiry of the
// agreed/statutory period. A KQ5 alarm alone supplies neither observation.
export function withdrawalReview(input: {
  scope: Scope, expiry: AckObservation | null, checkedAt: string,
  delivery: 'in_time' | 'missing' | 'late' | 'unknown', prescribed: boolean | null
}) {
  const held = { state: 'uncertain', channel: null, authorizeSend: false } as const
  const { scope, expiry, checkedAt, delivery, prescribed } = input
  if (!expiry || !bound(scope, expiry)) return held
  try {
    instant(checkedAt)
    instant(expiry.at)
    const limit = instantMicros(expiry.at)
    const now = instantMicros(checkedAt)
    if (limit === null || now === null) return held
    if (delivery === 'in_time') return { ...held, state: 'not_applicable' }
    if (!['missing', 'late'].includes(delivery)) return held
    if (now < limit) return { ...held, state: 'waiting' }
    if (typeof prescribed !== 'boolean') return held
    return { state: 'review_now', channel: prescribed ? 'prescribed_message' : 'email',
      authorizeSend: false, bindingContinuesWithoutTimelyWithdrawal: true }
  } catch {
    return held
  }
}
