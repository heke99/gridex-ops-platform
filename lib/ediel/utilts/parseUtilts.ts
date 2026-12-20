import { segmentComposite, tokenizeEdifact, type EdifactTokenizeResult } from '@/lib/ediel/core/edifactTokenizer'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { isUtiltsE5SE5A } from './canonicalObservationScope'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { parseUtiltsRuntimeFacts, normalizeUtiltsRuntimePayload, type UtiltsRuntimeFacts } from '@/lib/ediel/utiltsEngine'

export type UtiltsSubtype = 'E66-KVART' | 'E66-SCH' | 'E31-SCH' | 'S02' | 'S03' | 'UTILTS-ERR' | 'UNKNOWN'

export type ParsedUtilts = UtiltsRuntimeFacts & {
  una: EdifactServiceStringAdvice
  qualifiedHeaderExtensions: boolean
  utiltsSubtype: UtiltsSubtype
}

export function resolveUtiltsSubtype(facts: Pick<UtiltsRuntimeFacts, 'messageCode' | 'resolution' | 'isUtiltsErr' | 'applicationReference'>): UtiltsSubtype {
  const code = String(facts.messageCode ?? '').toUpperCase()
  const appRef = String(facts.applicationReference ?? '').toUpperCase()
  const resolution = String(facts.resolution ?? '').toUpperCase()

  if (facts.isUtiltsErr || code === 'ERR') return 'UTILTS-ERR'
  if (code === 'E66' && (appRef.includes('E66-T') || resolution === '15')) return 'E66-KVART'
  if (code === 'E66') return 'E66-SCH'
  if (code === 'E31') return 'E31-SCH'
  if (code === 'S02') return 'S02'
  if (code === 'S03') return 'S03'
  return 'UNKNOWN'
}

// T 24-A-7 §7.5. Ignore unused data only for a qualified inbound message.
function qualifiedE66Extensions(wire: EdifactTokenizeResult): boolean {
  const { segments, una } = wire
  const extended = segments.some(segment => {
    if (segment.tag === 'LOC' && ['172', '239'].includes(segmentComposite(segment, 1, una)[0])) {
      return segment.elements.length > 3 || segmentComposite(segment, 2, una).length > 3
    }
    if (segment.tag === 'RFF') return segmentComposite(segment, 1, una).length > 2
    if (segment.tag === 'MEA') return segment.elements.length > 4 || !!segment.elements[2] ||
      segmentComposite(segment, 3, una).length > 1
    if (segment.tag !== 'LIN') return false
    const product = segmentComposite(segment, 3, una)
    return segment.elements.length > 4 || !!segment.elements[1] || !!segment.elements[2] ||
      !!product[1] || !!product[2] || product.length > 4
  })
  if (!extended) return false
  const headers = segments.filter(segment => segment.tag === 'UNH')
  if (headers.length !== 1 || !isUtiltsE5SE5A(headers[0], una)) return false
  const grammar = validateUnsmGrammar(wire, { direction: 'inbound' })
  return grammar.qualification === 'qualified' && grammar.syntaxOk
}

export function parseUtilts(rawPayload: string): ParsedUtilts {
  const facts = parseUtiltsRuntimeFacts(rawPayload)
  const wire = tokenizeEdifact(rawPayload)
  return {
    ...facts,
    una: wire.una,
    qualifiedHeaderExtensions: facts.messageCode === 'E66' && qualifiedE66Extensions(wire),
    utiltsSubtype: resolveUtiltsSubtype(facts),
  }
}

export function normalizeParsedUtiltsPayload(parsed: ParsedUtilts): Record<string, unknown> {
  return {
    ...normalizeUtiltsRuntimePayload(parsed),
    utiltsSubtype: parsed.utiltsSubtype,
  }
}
