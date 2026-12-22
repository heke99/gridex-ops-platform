import { parseUna } from '@/lib/ediel/core/una'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { prodatTokenFieldDiagnostic, type DiagnosticInput } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatRegisterGroups, prodatRegisterMessageSegments } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { findProdatSubtypeRule } from '@/lib/ediel/rulebook/prodatSubtypeRegistry'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'

/** The register's answer for one LIN, counted from zero in the received original. */
export type ConsumptionReferenceLookup = { lineIndex: number; result: 'known' | 'unknown' }

/** PM.13: field 319 of a received Z04D must exist at the receiving company.
 * A missing, misplaced or malformed reference is answered by the ordinary
 * checks. `undecided` lists facilities without one clear answer: the caller
 * holds the message, it never rejects because a lookup is absent. */
export function receivedZ04DConsumptionReference(input: DiagnosticInput, results: readonly ConsumptionReferenceLookup[]): { issues: EdielRulebookIssue[]; undecided: number[] } {
  const issues: EdielRulebookIssue[] = [], undecided: number[] = []
  if (input.code !== 'Z04') return { issues, undecided }
  const una = input.una ?? parseUna(null)
  for (const group of prodatRegisterGroups(prodatRegisterMessageSegments(input.rawSegments ?? [], una), una, input.code).groups) {
    const reasons = prodatCharacteristicValues('223', group.segments, una)
    if (group.registerPosition !== 1 || reasons.length !== 1 || findProdatSubtypeRule(reasons[0], 'Z04')?.subtype !== 'D') continue
    const party = group.segments.findIndex(token => token.tag === 'NAD')
    const references = group.segments.slice(0, party < 0 ? undefined : party).filter(token => {
      const [qualifier, value, ...rest] = token.tag === 'RFF' ? segmentComposite(token, 1, una) : []
      return qualifier?.trim().toUpperCase() === 'Z07' && !!value?.trim() && value.length <= 25 && !rest.some(part => part.trim())
    })
    if (!references.length) continue
    const answers = results.filter(row => row.lineIndex === group.lineIndex)
    if (references.length !== 1 || answers.length !== 1 || !['known', 'unknown'].includes(answers[0].result)) undecided.push(group.lineIndex)
    else if (answers[0].result === 'unknown') issues.push({
      prodatDiagnostic: prodatTokenFieldDiagnostic('319', input, references[0], 'R44.5.6:PM.13'), scope: 'prodat_dependent', severity: 'error', blocking: true,
      code: 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN', title: 'Okänd referens till anläggning', fieldPath: 'RFF+Z07',
      description: 'Z04D fält 319: anläggningen finns inte i bolagets register.',
    })
  }
  return { issues, undecided }
}
