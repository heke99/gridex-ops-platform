import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { observeUtiltsFieldScopes } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { isStaticUtiltsApplicationReferenceAllowed } from '@/lib/ediel/rulebook/utiltsApplicationReference'

// E16, U pp.20 n.8,53. A listed TIM BPI can still address a role that no
// longer receives daily settlement. SG5 NAD identities do not identify the
// recipient. Neither a role mismatch nor missing authority proves a BPI error.
export function settlementRecipientReview(raw: string, code: 'E31' | 'S01'): 'E16' | 'E33' | undefined {
  const { headers, una } = observeUtiltsFieldScopes(raw)
  for (const header of headers) {
    if (header.messageCode !== code) continue
    const unb = header.segments.find(segment => segment.tag === 'UNB')
    const app = segmentComposite(unb, 7, una)[0]?.trim().toUpperCase()
    if (!app || !isStaticUtiltsApplicationReferenceAllowed({ messageCode: code, applicationReference: app })) continue
    const roles = new Set([app.split('-')[1]])
    for (const segment of header.segments) {
      if (segment.tag === 'NAD') roles.add(segmentComposite(segment, 1, una)[0]?.trim().toUpperCase())
    }
    if (code === 'E31' && app.endsWith('-T') && (roles.has('DDQ') || roles.has('DDK'))) return 'E16'
    // E33 is an internal restriction on receiving as BRP. A supplier's
    // external BRP in the transaction (SG5) does not make it the recipient.
    if (roles.has('DDK')) return 'E33'
  }
}
