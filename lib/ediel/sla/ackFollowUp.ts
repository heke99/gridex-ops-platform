import { evaluateProdatTransactionReason } from '@/lib/ediel/prodat/prodatTransactionReason'
import { parseEdifactMessageFacts } from '@/lib/ediel/core/edifactSegments'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna } from '@/lib/ediel/core/una'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { prodatReferenceEntries } from '@/lib/ediel/prodat/prodatReferenceFields'
import { readProdatParty } from '@/lib/ediel/prodat/prodatPartyFields'
import { instantMicros } from '@/lib/billing/underlayIntervals'
import { canonicalZ01BusinessResponseDeadlineMinutes } from '@/lib/ediel/rulebook/deadlinePolicy'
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
    const minutes = canonicalZ01BusinessResponseDeadlineMinutes(new Date(start))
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
