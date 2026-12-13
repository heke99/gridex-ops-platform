import { segmentComposite, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { canonicalUtiltsTransactions } from './canonicalObservationScope'
import { getUtiltsFieldRequirement } from './utiltsFaltPlacering'

export type UtiltsMonetaryCodeViolation = {
  code: 'UTILTS_MONETARY_CODE_INVALID'
  field: '522' | '523' | '269a' | '269b'
  description: string
  transactionId: string | null
  missing: false
  occurrence: { segmentIndex: number; elementIndex: number; componentIndex: number }
}

const CURRENCY = /^[A-Z]{3}$/
const SOURCE = 'U 25.A-5 bilaga 1 s.121 och s.127'

/**
 * Anvisningskontroll av fördefinierade koder och valutaformat för belopp och
 * pris (U 25.A-5, SHA-256 b76a61b9…, bilaga 1 s.127): MOA/C516/5025=9 (fält
 * 522), MOA/C516/6345 tre bokstäver A–Z (269a), PRI/C509/5125=CAL (523),
 * CUX/C504/6347=2 och CUX/C504/6345 tre bokstäver A–Z (269b). Fel kod ger
 * ERC 42 enligt s.121. Kontrollen gäller endast meddelandetyper där fälten är
 * D (S01/S05, U s.58). Formellt korrekt men okänd ISO 4217-kod avvisas inte
 * här: tabellen kräver tre bokstäver och avvisning för enbart okänd kod är
 * en öppen fråga. Saknade värden hanteras av befintliga ägare (ERC 41).
 */
export function utiltsMonetaryCodeGuideViolations(segments: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): UtiltsMonetaryCodeViolation[] {
  const start = segments.findIndex(segment => segment.tag === 'UNH')
  if (start < 0) return []
  const code = segmentComposite(segments.find(segment => segment.tag === 'BGM'), 1, una)[0] ?? null
  const used = (field: '522' | '523') => getUtiltsFieldRequirement(code, field) === 'D'
  const amountUsed = used('522'), priceUsed = used('523')
  if (!amountUsed && !priceUsed) return []
  const violations: UtiltsMonetaryCodeViolation[] = []
  for (const transaction of canonicalUtiltsTransactions(segments.slice(start), una, 0)) for (const observation of transaction.observations) {
    const report = (field: UtiltsMonetaryCodeViolation['field'], segmentIndex: number, componentIndex: number, what: string) =>
      violations.push({ code: 'UTILTS_MONETARY_CODE_INVALID', field, description: `Eget fält ${field}: ${what} (${SOURCE}).`,
        transactionId: transaction.transactionId, missing: false, occurrence: { segmentIndex, elementIndex: 1, componentIndex } })
    for (const segment of observation.segments) {
      const parts = segmentComposite(segment, 1, una)
      if (segment.tag === 'MOA' && amountUsed) {
        if (parts[0] !== '9') report('522', segment.index, 0, 'MOA/C516/5025 ska vara 9')
        else if (parts[2] && !CURRENCY.test(parts[2])) report('269a', segment.index, 2, 'valuta MOA/C516/6345 ska vara tre bokstäver A–Z')
      }
      if (segment.tag === 'PRI' && priceUsed && parts[0] !== 'CAL') report('523', segment.index, 0, 'PRI/C509/5125 ska vara CAL')
      if (segment.tag === 'CUX' && priceUsed) {
        if (parts[0] !== '2') report('269b', segment.index, 0, 'CUX/C504/6347 ska vara 2')
        else if (parts[1] && !CURRENCY.test(parts[1])) report('269b', segment.index, 1, 'valuta CUX/C504/6345 ska vara tre bokstäver A–Z')
      }
    }
  }
  return violations
}
