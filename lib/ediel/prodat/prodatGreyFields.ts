import type {EdielRulebookIssue} from '@/lib/ediel/rulebook/rulebook'

/** F03, GR.01–GR.22: fields a received PRODAT may never be rejected for. The rest of the message is
 * accepted and the finding is kept as an internal note. A field outside the listed messages is unused
 * there, and an unused field alone is no ground for a negative APERAK either, so the number decides.
 * Sending is not affected: every requirement still applies to an outbound PRODAT. */
export const PRODAT_GREY_FIELDS: ReadonlySet<string> = new Set([
  '204', '212', '215', '219', '225', '229', '230', '237', '240', '249', '250', '251', '252', '253',
  '258', '301', '303', '308', '315', '316', '317', '318',
])

/** The whole invoicee group is grey. Its structural findings have no field number of their own. */
const INVOICEE_PATH = 'NAD+IV'

export function isGreyProdatFinding(issue: Pick<EdielRulebookIssue, 'prodatDiagnostic' | 'fieldPath'>): boolean {
  const diagnostic = issue.prodatDiagnostic
  if (diagnostic?.kind === 'field') return PRODAT_GREY_FIELDS.has(diagnostic.fieldNumber)
  return diagnostic?.kind !== 'application' && issue.fieldPath === INVOICEE_PATH
}

/** Received PRODAT only. Code, description and physical occurrence stay on the note. */
export function greyFindingsAsInternalNotes(issues: readonly EdielRulebookIssue[]): EdielRulebookIssue[] {
  return issues.map(issue => (issue.blocking || issue.severity === 'error') && isGreyProdatFinding(issue)
    ? {...issue, severity: 'warning', blocking: false} : issue)
}
