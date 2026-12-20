import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatFieldDiagnostic, prodatLocalDiagnostic } from './prodatFieldDiagnostic'
import { projectProdatDiagnostics } from './prodatDiagnosticProjection'
import type { EdifactValidationIssue } from '@/lib/ediel/core/edifactValidation'
import { parseProdat } from '@/lib/ediel/prodat/parseProdat'
import { permissionAckFieldsFromPayload } from '@/lib/ediel/prodat/prodatPermissionAckFields'

type BusinessIssue = EdifactValidationIssue & {
  field?: { number: '209' | '261' | '325'; lineIndex: number }
}

export function validateProdatBusinessRules(rawPayload: string): BusinessIssue[] {
  const parsed = parseProdat(rawPayload)
  const issues: BusinessIssue[] = []

  if (parsed.lineItems.length === 0) {
    issues.push({ severity: 'error', code: 'prodat_missing_line_item', message: 'PRODAT saknar LIN/objektrad.' })
  }

  // F209 is excluded on Z14N in P26 and P27. Only the same physical LIN's
  // unambiguous F223 can identify a denial. F322 and A209 are separate checks.
  const reply = parsed.messageCode === 'Z14' ? permissionAckFieldsFromPayload(rawPayload) : null
  for (const item of parsed.lineItems) {
    const denial = reply?.code === 'Z14' && reply.objects[item.sourceOrder]?.reason === 'Z96'
    if (parsed.messageCode !== 'Z13' && !item.meteringPointId && !denial) {
      issues.push({ severity: 'error', code: 'prodat_missing_metering_point',
        field: { number: '209', lineIndex: item.sourceOrder }, message: 'LIN-rad saknar anläggnings-id/mätpunkt.' })
    }
    // Z13 identifies the agreement (F261), Z18 the permission (F325).
    if (parsed.messageCode === 'Z18' && !item.permissionId) {
      issues.push({ severity: 'error', code: 'prodat_z18_permission_id_missing',
        field: { number: '325', lineIndex: item.sourceOrder }, message: 'PRODAT Z18 ska innehålla RFF+Z09 med tillståndets id.' })
    }
    if (parsed.messageCode === 'Z13' && !item.agreementReference) {
      issues.push({ severity: 'error', code: 'prodat_missing_agreement_reference',
        field: { number: '261', lineIndex: item.sourceOrder }, message: 'Mätvärdesåtkomst kräver avtalsreferens.' })
    }
  }

  return issues
}

// Preserve the physical LIN and its own references all the way to A904/A905.
// A message-level structural issue has no field occurrence.
export function assessProdatBusinessRules(rawPayload: string) {
  const issues = validateProdatBusinessRules(rawPayload)
  const fields = issues.filter(issue => issue.field !== undefined)
  const unscoped = issues.filter(issue => !issue.field)
  if (!fields.length) return { ...projectProdatDiagnostics([]), unscoped }

  const wire = tokenizeEdifact(rawPayload)
  const rawSegments = wire.segments.map(token => token.raw)
  const input = { rawSegments, una: wire.una }
  const multiple = wire.segments.filter(token => token.tag === 'UNH').length > 1
  const projected = projectProdatDiagnostics(fields.map(issue => {
    const { number, lineIndex } = issue.field!
    const rule = 'PRODAT:' + number
    const diagnostic = prodatFieldDiagnostic(number, 'missing', input, [], rule, lineIndex, 'object')
    const owned = diagnostic.kind === 'field' && diagnostic.occurrence.lineIndex === lineIndex &&
      !multiple && !Object.values(diagnostic.occurrence.ownReferences ?? {}).some(ref => ref.kind === 'unavailable')
    return {
      code: issue.code, severity: issue.severity, title: issue.message, description: issue.message,
      prodatDiagnostic: owned ? diagnostic : prodatLocalDiagnostic('internal', rule, 'Ambiguous PRODAT field owner'),
    }
  }))
  return { ...projected, unscoped }
}
