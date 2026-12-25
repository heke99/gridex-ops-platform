import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { observeUtiltsFieldScopes } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { isStaticUtiltsApplicationReferenceAllowed } from '@/lib/ediel/rulebook/utiltsApplicationReference'

// E16, U pp.20 n.8,53. A listed TIM BPI can still address a role that no
// longer receives daily settlement. SG5 NAD identities do not identify the
// recipient. Neither a role mismatch nor missing authority proves a BPI error.
// The owner wants E31-T to a supplier received: note 8 says what grid owners send,
// not that a receiver must stop it. Only the supplier role alone passes.
export function settlementRecipientReview(raw: string, code: 'E31' | 'S01'): 'E16' | 'E33' | undefined {
  const { headers, una } = observeUtiltsFieldScopes(raw)
  for (const header of headers) {
    if (header.messageCode !== code) continue
    const unb = header.segments.find(segment => segment.tag === 'UNB')
    const app = segmentComposite(unb, 7, una)[0]?.trim().toUpperCase()
    if (!app || !isStaticUtiltsApplicationReferenceAllowed({ messageCode: code, applicationReference: app })) continue
    const named = header.segments.filter(segment => segment.tag === 'NAD')
      .map(segment => segmentComposite(segment, 1, una)[0]?.trim().toUpperCase()).filter(role => role !== 'MS' && role !== 'MR')
    const roles = new Set([app.split('-')[1], ...named])
    const supplierOnly = app.split('-')[1] === 'DDQ' && named.length === 1 && named[0] === 'DDQ'
    if (code === 'E31' && app.endsWith('-T') && !supplierOnly && (roles.has('DDQ') || roles.has('DDK'))) return 'E16'
    // E33 is an internal restriction on receiving as BRP. A supplier's
    // external BRP in the transaction (SG5) does not make it the recipient.
    if (roles.has('DDK')) return 'E33'
  }
}
