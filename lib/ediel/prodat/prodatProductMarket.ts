import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna } from '@/lib/ediel/core/una'
import { prodatRegisterTokens } from '@/lib/ediel/prodat/prodatRegisterFields'
import type { FieldMatrixEvaluationInput } from '@/lib/ediel/rulebook/fieldMatrix'

/** Field311 P16 defines both electricity references. Market evidence does not
 * authorize a process: the unchanged canonical policy separately binds Z06 to DDQ.
 */
const PRODAT_ELECTRICITY_REFERENCES: readonly string[] = Object.freeze(['23-DDQ-PRODAT', '23-DGI-PRODAT'])

/** Field311 (P p16): the actual first interchange supplies the market.
 * Full messages cannot borrow a cached EL label when UNB is missing/invalid.
 * Only genuinely detached field fragments may use an explicit application ref.
 */
export function prodatProductMarket(input: FieldMatrixEvaluationInput): 'electricity' | null {
  const una = input.una ?? parseUna(null)
  const tokens = prodatRegisterTokens(input.rawSegments ?? [], una)
  const end = tokens.findIndex(token => ['UNT', 'UNZ'].includes(token.tag))
  const first = end < 0 ? tokens : tokens.slice(0, end)
  const unbs = first.filter(token => token.tag === 'UNB')
  if (!tokens.some(token => ['UNB', 'UNH', 'BGM', 'UNT', 'UNZ'].includes(token.tag))) {
    return typeof input.applicationReference === 'string' && PRODAT_ELECTRICITY_REFERENCES.includes(input.applicationReference) ? 'electricity' : null
  }
  if (unbs.length !== 1) return null
  const body = first.find(token => ['UNH', 'BGM', 'LIN'].includes(token.tag))
  if (!body || unbs[0].index >= body.index) return null
  const reference = segmentComposite(unbs[0], 7, una)
  return reference.length === 1 && PRODAT_ELECTRICITY_REFERENCES.includes(reference[0]) ? 'electricity' : null
}
