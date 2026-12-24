// r4456: NY.05, F19
import { segmentComposite, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'

type Transaction = {
  readonly transaktion: string | null
  readonly segment: readonly EdifactTokenizedSegment[]
}
export type UtiltsReasonFinding = {
  field: '223'
  transactionIndex: number
  transactionId: string | null
  segmentIndex: number | null
  actual: string | null
  expected: string | null
  problem: 'missing' | 'duplicate' | 'code' | 'list' | 'agency' | 'mixed' | 'settlement' | 'agreement' | 'role'
}

function settlementReason(head: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice) {
  const methods = head.filter(s => s.tag === 'CCI' && segmentComposite(s,3,una)[0] === 'E02')
  if (methods.length !== 1) return null
  const [,typeList,typeAgency,...rest] = segmentComposite(methods[0],3,una)
  if (typeList !== '' || typeAgency !== '260' || rest.length) return null
  const value = head[head.indexOf(methods[0])+1]
  if (value?.tag !== 'CAV') return null
  const [method,list,agency,...extra] = segmentComposite(value,1,una)
  if (list !== '' || agency !== '260' || extra.length) return null
  return method === 'E01' ? 'E43' : method === 'E02' ? 'E44' : null
}

/** Diagnostics for a single incoming data message. Use the qualified recipient
 * role, never the identity of a supplier mentioned inside a transaction. An
 * agreement finding requires evidence from the existing authority. It is not
 * a rejection or an authorization to accept an exception. */
export function utiltsReasonChecks(input: {
  messageCode: string
  receiverRole: 'DDQ' | 'DGI' | null
  transactions: readonly Transaction[]
  una: EdifactServiceStringAdvice
}): UtiltsReasonFinding[] {
  const { messageCode, receiverRole, transactions, una } = input
  if (!['S02','S03','E31','S05','S07','E66'].includes(messageCode)) return []
  const findings: UtiltsReasonFinding[] = []
  const reasons = new Set<string>()
  const occurrences: Omit<UtiltsReasonFinding,'problem'>[] = []
  transactions.forEach(({ segment,transaktion }, transactionIndex) => {
    const firstSeq = segment.findIndex(s => s.tag === 'SEQ')
    const head = firstSeq < 0 ? segment : segment.slice(0,firstSeq)
    const matches = head.filter(s => s.tag === 'STS' && segmentComposite(s,1,una)[0] === '7')
    const own = matches.length === 1 ? matches[0] : null
    const [value,list,agency,...extra] = segmentComposite(own,3,una)
    const actual = value || null
    const supported = receiverRole === 'DDQ' || (receiverRole === 'DGI' && messageCode === 'E66')
    const expected = !supported ? null
      : messageCode === 'S02' || messageCode === 'S03' ? 'Z01'
      : messageCode === 'S07' ? 'E23'
      : messageCode === 'E66' ? (receiverRole === 'DGI' ? 'E23' : 'E88')
      : settlementReason(head,una)
    const occurrence = { field:'223' as const, transactionIndex, transactionId:transaktion,
      segmentIndex:own?.index ?? null, actual, expected }
    if (actual) {
      occurrences.push(occurrence)
      reasons.add(actual)
    }
    const report = (problem: UtiltsReasonFinding['problem']) => findings.push({...occurrence,problem})
    if (matches.length > 1) report('duplicate')
    else if (!actual) report('missing')
    else {
      if (!supported) report('role')
      else if (!expected) report('settlement')
      else if (actual !== expected) report(messageCode === 'E66' || messageCode === 'S07' ? 'agreement' : 'code')
      if (list !== (actual === 'Z01' ? 'SVK' : '')) report('list')
      if (agency !== '260' || extra.length) report('agency')
    }
  })
  if (reasons.size > 1) for (const occurrence of occurrences) findings.push({...occurrence,problem:'mixed'})
  return findings
}
