import {
  segmentComposite,
  tokenizeEdifact,
  type EdifactTokenizeResult,
} from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import {
  parseUtiltsRuntimeFacts,
  normalizeUtiltsRuntimePayload,
  type UtiltsRuntimeFacts,
} from '@/lib/ediel/utiltsEngine'
import { qualifiedE66Extensions, isUtiltsE5SE5A, utiltsHeaderDtm, observationTimezone, utiltsQualityResolution } from './canonicalObservationScope'
import { normalizeEdifactResolution } from './resolution'

export type UtiltsSubtype = 'E66-KVART' | 'E66-SCH' | 'E31-KVART' | 'E31-SCH' | 'S02' | 'S03' | 'UTILTS-ERR' | 'UNKNOWN'

export type ParsedUtilts = UtiltsRuntimeFacts & {
  una: EdifactServiceStringAdvice
  utiltsSubtype: UtiltsSubtype
  transactionSubtypes: UtiltsSubtype[]
  e66ReferenceProfile?: boolean
  qualifiedHeaderExtensions?: boolean
  observationTimezone: ReturnType<typeof observationTimezone>
}

// U 25.A-5 F508. The generic duration converter also accepts legacy
// minute-only inputs. A wire observation requires its own complete C507.
export function utiltsEnergyResolution(facts: UtiltsRuntimeFacts, index: number, una: EdifactServiceStringAdvice) {
  const scope = facts.utiltsObservedTransactions?.[index]
  const transaction = facts.transactions[index]
  if (!scope || !transaction || !scope.transactionId || scope.transactionId !== transaction.transactionId) return null
  const dtm = utiltsHeaderDtm(scope, '354', una)
  if (!dtm || dtm.value !== transaction.resolution || dtm.format !== transaction.resolutionFormat) return null
  const { value, format } = dtm
  if (utiltsQualityResolution(dtm) === 'unknown') return null
  return normalizeEdifactResolution({ value, format })
}

function transactionSubtypes(facts: UtiltsRuntimeFacts, wire: EdifactTokenizeResult): UtiltsSubtype[] {
  const code = facts.messageCode
  const app = facts.applicationReference
  if ((code !== 'E66' && code !== 'E31') || !app || !UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES[code].includes(app))
    return []
  const headers = wire.segments.filter((s) => s.tag === 'UNB')
  if (
    headers.length !== 1 ||
    wire.segments.filter((s) => s.tag === 'UNH').length !== 1 ||
    facts.utiltsObservedTransactions?.length !== facts.transactions.length
  )
    return []
  const reference = segmentComposite(headers[0], 7, wire.una)
  if (reference.length !== 1 || reference[0] !== app) return []
  // F311 -T covers both quarter-hourly and hourly data. This label
  // describes the interval only, never process eligibility or an agreement.
  return facts.transactions.map((_, index) => {
    const duration = utiltsEnergyResolution(facts, index, wire.una)
    if (app.endsWith('-T') && duration === 'PT15M') return code === 'E66' ? 'E66-KVART' : 'E31-KVART'
    if (app.endsWith('-S') && duration === 'P1M') return code === 'E66' ? 'E66-SCH' : 'E31-SCH'
    return 'UNKNOWN'
  })
}

export function resolveUtiltsSubtype(
  facts: Pick<UtiltsRuntimeFacts, 'messageCode' | 'resolution' | 'isUtiltsErr' | 'applicationReference'> & {
    transactionSubtypes?: UtiltsSubtype[]
  },
): UtiltsSubtype {
  const code = String(facts.messageCode ?? '').toUpperCase()
  if (facts.isUtiltsErr || code === 'ERR') return 'UTILTS-ERR'
  if (code === 'S02') return 'S02'
  if (code === 'S03') return 'S03'
  const types = facts.transactionSubtypes
  if (types?.length && types.every((type) => type === types[0])) return types[0]
  return 'UNKNOWN'
}

export function parseUtilts(rawPayload: string): ParsedUtilts {
  const facts = parseUtiltsRuntimeFacts(rawPayload)
  const wire = tokenizeEdifact(rawPayload)
  const headers = wire.segments.filter(segment => segment.tag === 'UNH')
  const parsed = {
    ...facts,
    una: wire.una,
    e66ReferenceProfile: facts.messageCode === 'E66' && headers.length === 1 && isUtiltsE5SE5A(headers[0], wire.una),
    qualifiedHeaderExtensions: facts.messageCode === 'E66' && qualifiedE66Extensions(wire),
    observationTimezone: observationTimezone(wire),
    transactionSubtypes: transactionSubtypes(facts, wire),
  }
  return { ...parsed, utiltsSubtype: resolveUtiltsSubtype(parsed) }
}

export function normalizeParsedUtiltsPayload(parsed: ParsedUtilts): Record<string, unknown> {
  return {
    ...normalizeUtiltsRuntimePayload(parsed),
    utiltsSubtype: parsed.utiltsSubtype,
  }
}
