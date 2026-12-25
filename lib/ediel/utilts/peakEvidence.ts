// r4456: R5.23, NY.29, F34
import { createHash } from 'node:crypto'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsRuntimeTransaction, UtiltsValidationIssue } from '@/lib/ediel/utiltsEngine.part-1'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions, inUtiltsHeaderSlot, isUtiltsE5SE5A } from './canonicalObservationScope'
import { utiltsRegelTidpunkt } from './registerKontroll'
import { utiltsReviewLog } from './reviewLog'

// R5.23. A trusted caller may supply a lookup of limits already attested for
// the relevant point or product, period and unit. Never read a limit from a
// message or its parsed metadata. No register is assumed when none is provided.
export type PeakLimitScope = Readonly<{
  companyId: string
  environment: EdielMessageRow['environment']
  messageId: string
  sourceSha256: string
  receivedAt: string
  messageIndex: number
  transactionIndex: number
  observationIndex: number
  segmentIndex: number
}>
export type AttestedPeakLimitLookup = (scope: PeakLimitScope) => (PeakLimitScope & { readonly limit: string }) | null

export function scopedPeakLimit(message: EdielMessageRow, receivedAt: string, lookup?: AttestedPeakLimitLookup):
  Parameters<typeof utiltsReviewLog>[0]['peakLimit'] {
  if (typeof lookup !== 'function' || !message.company_id || !message.id || !message.raw_payload
    || receivedAt.startsWith('1970-') || !['test','production'].includes(message.environment)) return undefined
  const source = {
    companyId: message.company_id, environment: message.environment, messageId: message.id, receivedAt,
    sourceSha256: createHash('sha256').update(message.raw_payload, 'utf8').digest('hex'),
  }
  return position => {
    const scope = Object.freeze({ ...source, ...position })
    try {
      const proof = lookup(scope)
      if (!proof || typeof proof.limit !== 'string') return null
      for (const key of Object.keys(scope) as (keyof PeakLimitScope)[]) {
        if (proof[key] !== scope[key]) return null
      }
      return proof.limit
    } catch {
      return null
    }
  }
}

type PointScope = PeakLimitScope & { readonly meterPointId: string }
export type PointPeakLimitLookup = (scope: PointScope) => (PointScope & { readonly limit: string }) | null

// A product limit alone cannot preserve a reply. Match a single original
// transaction and its own LOC+172 before asking for independent point evidence.
export function pointPeakEvidence(message: EdielMessageRow, transactions: UtiltsRuntimeTransaction[], referenceDate: string,
  lookup: PointPeakLimitLookup): (issue: UtiltsValidationIssue, transaction: UtiltsRuntimeTransaction) => boolean {
  const none = () => false
  if (typeof lookup !== 'function' || message.message_family !== 'UTILTS' || message.message_code !== 'E66'
    || message.direction !== 'inbound' || !message.raw_payload || message.acknowledged_at || message.ack_outcome
    || message.status === 'acknowledged' || [message.contrl_status,message.aperak_status,message.utilts_err_status].includes('sent')) return none
  try {
    const { segments, una } = tokenizeEdifact(message.raw_payload)
    const headers = segments.filter(s => s.tag === 'UNH')
    if (headers.length !== 1 || !isUtiltsE5SE5A(headers[0], una) || segments.filter(s => s.tag === 'UNT').length !== 1) return none
    const original = canonicalUtiltsTransactions(segments.slice(segments.indexOf(headers[0])), una, 0)
    if (original.length !== transactions.length) return none
    const ids = new Set(original.map(tx => tx.transactionId))
    if (ids.size !== original.length) return none
    const points = original.map((tx, index) => {
      const current = transactions[index]
      if (!current.meterPointId || current.regulatingObjectPresent || !tx.transactionId || tx.transactionId !== current.transactionId) return null
      const locations = tx.segments.filter(s => s.tag === 'LOC' && ['172','175'].includes(segmentComposite(s,1,una)[0]))
      if (locations.length !== 1 || !inUtiltsHeaderSlot(tx, locations[0]) || segmentComposite(locations[0],1,una)[0] !== '172'
        || segmentComposite(locations[0],2,una)[0] !== current.meterPointId) return null
      return current.meterPointId
    })
    const peakLimit = scopedPeakLimit(message, utiltsRegelTidpunkt(message), scope => {
      const meterPointId = points[scope.transactionIndex]
      if (!meterPointId) return null
      const proof = lookup(Object.freeze({ ...scope, meterPointId }))
      return proof?.meterPointId === meterPointId ? proof : null
    })
    if (!peakLimit) return none
    const log = utiltsReviewLog({ rawPayload: message.raw_payload, receiverRole: null, referenceDate, peakLimit })
    const verified = new Map(log?.findings.filter(f => f.field === '521' && f.response === 'UTILTS-ERR E97')
      .map(f => [f.segmentIndex, f]))
    return (issue, transaction) => {
      const pos = issue.utiltsPeakPosition
      if (!pos || issue.kind !== 'functional' || issue.severity !== 'error' || issue.utiltsErrCode !== 'E97'
        || issue.segment !== 'QTY+42' || (issue.referenceNumber ?? issue.lineItemReference) !== transaction.transactionId
        || (issue.lineItemReference != null && issue.lineItemReference !== transaction.transactionId)) return false
      const finding = verified.get(pos.segmentIndex)
      return !!finding && finding.messageIndex === pos.messageIndex && finding.transactionIndex === pos.transactionIndex
        && finding.observationIndex === pos.observationIndex && transactions[pos.transactionIndex] === transaction
    }
  } catch {
    return none
  }
}
