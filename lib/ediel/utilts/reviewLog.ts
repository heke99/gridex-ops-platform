// r4456: forward-only review edition. No response, hold or persistence decisions.
import { segmentComposite, tokenizeEdifact, type EdifactTokenizedSegment as Segment } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions } from './canonicalObservationScope'
import { utiltsCodeChecks, type UtiltsCodeFinding } from './codeChecks'
import { canonicalUtiltsDecimal } from './exactDecimal'
import { checkUtiltsObservations, type ObservationFinding } from './observationChecks'
import { utiltsReasonChecks, type UtiltsReasonFinding } from './reasonChecks'

type Position = { messageIndex: number; transactionIndex: number }
type PeakPosition = Position & { observationIndex: number; segmentIndex: number }
type Input = {
  rawPayload: string | null | undefined
  referenceDate: string
  receiverRole: 'DDQ' | 'DGI' | null
  answered?: boolean
  // Only for evidence already qualified for this exact source and occurrence.
  // A peak upper bound must be stated in the same unit, using a decimal point.
  peakLimit?: (position: PeakPosition) => string | null
  agreement?: (position: Position) => boolean | null
}
type Response = 'APERAK 41' | 'APERAK 42' | 'UTILTS-ERR E90' | 'UTILTS-ERR E97'
export type UtiltsReviewFinding = {
  rule: 'NY.05' | 'NY.29' | 'F04' | 'F05' | 'F07' | 'F08' | 'F19'
  field: string
  problem: UtiltsCodeFinding['problem'] | UtiltsReasonFinding['problem'] | ObservationFinding['reason'] | 'E90'
  messageIndex: number
  transactionIndex: number | null
  observationIndex: number | null
  segmentIndex: number | null
  status: 'error' | 'review'
  response: Response | null
}
export type UtiltsReviewLog = {
  edition: 'r4456-2.21-v1'
  mode: 'logg'
  findings: UtiltsReviewFinding[]
}

function exceedsLimit(value: string, mark: string, bound: string | null | undefined): boolean | null {
  if (!bound) return null
  try {
    const quantity = canonicalUtiltsDecimal(value,mark)
    const limit = canonicalUtiltsDecimal(bound)
    if (limit.startsWith('-') || quantity.startsWith('-')) return null
    const [whole, fraction = ''] = quantity.split('.')
    const [max, tail = ''] = limit.split('.')
    if (whole.length !== max.length) return whole.length > max.length
    if (whole !== max) return whole > max
    // Canonical strings have no trailing zeroes. A longer matching prefix
    // therefore represents a strictly larger fraction.
    return fraction > tail
  } catch {
    return null
  }
}

/** Run only on a new, unanswered receipt. Message positions are physical
 * offsets within the envelope, never customer identifiers or copied values. */
export function utiltsReviewLog(input: Input): UtiltsReviewLog | null {
  if (input.answered || !input.rawPayload?.trim()) return null
  const { una, segments } = tokenizeEdifact(input.rawPayload)
  const findings: UtiltsReviewFinding[] = []
  let current: Segment[] | null = null
  let messageIndex = -1
  let inspected = false
  function inspect(message: Segment[]) {
    if (segmentComposite(message[0],2,una)[0] !== 'UTILTS') return
    const first = message.findIndex(s => s.tag === 'IDE')
    const header = message.slice(0, first < 0 ? undefined : first)
    const documents = header.filter(s => s.tag === 'BGM')
    if (documents.length !== 1) return
    inspected = true
    const messageCode = segmentComposite(documents[0],1,una)[0]
    const txs = canonicalUtiltsTransactions(message, una, messageIndex)
    const transactions = txs.map(tx => ({ transaktion: tx.transactionId, segment: tx.segments }))
    const context = { messageCode, transactions, una }
    const observationAt = new Map<number, number>()
    for (const tx of txs) for (const obs of tx.observations) {
      for (const s of obs.segments) observationAt.set(s.index,obs.observationIndex)
    }
    function log(rule: UtiltsReviewFinding['rule'], field: string, problem: UtiltsReviewFinding['problem'],
      transactionIndex: number | null, segmentIndex: number | null, response: Response | null) {
      findings.push({ rule, field, problem, messageIndex, transactionIndex, segmentIndex,
        observationIndex: segmentIndex === null ? null : observationAt.get(segmentIndex) ?? null,
        status: response ? 'error' : 'review', response })
    }
    for (const { rule, field, problem, transactionIndex, segmentIndex } of
      utiltsCodeChecks({ ...context, header, referenceDate: input.referenceDate })) {
      const response = field.includes('/') ? null : problem === 'missing' ? 'APERAK 41' : 'APERAK 42'
      log(rule,field,problem,transactionIndex,segmentIndex,response)
    }
    for (const { field, problem, transactionIndex, segmentIndex } of
      utiltsReasonChecks({ ...context, receiverRole: input.receiverRole })) {
      let response: Response | null = problem === 'missing' ? 'APERAK 41' : 'APERAK 42'
      if (problem === 'role' || problem === 'settlement') response = null
      if (problem === 'agreement') {
        const accepted = input.agreement?.({ messageIndex, transactionIndex })
        if (accepted === true) continue
        if (accepted !== false) response = null
      }
      log('NY.05',field,problem,transactionIndex,segmentIndex,response)
    }
    for (const tx of txs) {
      const peaks = new Map<number,string>()
      if (input.peakLimit && messageCode === 'E66') for (const obs of tx.observations) {
        for (const qty of obs.quantities) if (qty.qualifier === '42' && qty.value) peaks.set(qty.segmentIndex,qty.value)
      }
      for (const { field, reason, segmentIndex, observationIndex, transactionIndex, status } of checkUtiltsObservations(messageCode,tx,una)) {
        // A malformed number is already reported at its own position by F07.
        if (reason === 'invalid_peak') continue
        if ((reason === 'quantity_limit_unverified' || reason === 'E97') && observationIndex !== null && peaks.has(segmentIndex)) {
          const bound = input.peakLimit?.({ messageIndex, transactionIndex, observationIndex, segmentIndex })
          const exceeds = exceedsLimit(peaks.get(segmentIndex)!,una.decimalMark,bound)
          if (reason === 'E97' && exceeds !== null) {
            log('NY.29',field,'E97',transactionIndex,segmentIndex,'UTILTS-ERR E97')
            continue
          }
          if (exceeds === false) continue
          if (exceeds === true) {
            log('NY.29',field,'E90',transactionIndex,segmentIndex,'UTILTS-ERR E90')
            continue
          }
        }
        if (reason === 'E97') {
          log('NY.29',field,'quantity_limit_unverified',transactionIndex,segmentIndex,null)
          continue
        }
        const rule = field === '521' ? 'NY.29' : field === '527' ? 'F05' : field === '520' ? 'F08' : 'F04'
        const response = status === 'review' ? null
          : reason === 'register_required' ? 'APERAK 41' : 'APERAK 42'
        log(rule,field,reason,transactionIndex,segmentIndex,response)
      }
    }
  }
  for (const s of segments) {
    if (s.tag === 'UNH') {
      messageIndex++
      current = [s]
    } else if (s.tag === 'UNB' || s.tag === 'UNZ') current = null
    else if (s.tag === 'UNT') {
      if (current) inspect(current)
      current = null
    } else current?.push(s)
  }
  return inspected ? { edition: 'r4456-2.21-v1', mode: 'logg', findings } : null
}
