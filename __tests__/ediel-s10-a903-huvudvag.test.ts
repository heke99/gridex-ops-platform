// ediel-defect: E-A903-KODER
// Huvudvägen ger ERC 40 med A903 100–110 ur regelns vidFel, inte bara 109 (P 26.A r4 §3.3 s. 93).
import { describe, expect, it } from 'vitest'
import { raw, input, type Parts } from './fixtures/prodat-register'
import { head, own } from './fixtures/prodat-identity'
import { prodatApplicationDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { isQualifiedProdatApplicationError, projectProdatDiagnostics } from '@/lib/ediel/prodat/prodatDiagnosticProjection'

const body = (): Parts[] => own('1', '735123456789012345', 'CASE')

describe('A903 ur regeln i huvudvägen (E-A903-KODER)', () => {
  it('105 ger ERC 40/105 med P93-texten och är kvalificerad', () => {
    const wire = input(raw([...head(), ...body()]))
    const diagnostic = prodatApplicationDiagnostic('105', wire, wire.rawSegments, 'EDIEL-RULE:TEST', 0)
    expect(diagnostic).toMatchObject({ kind: 'application', ercCode: '40', applicationCode: '105' })
    const projected = projectProdatDiagnostics([{ code: 'EDIEL_RULE_APPLICATION_ERROR', severity: 'error', blocking: true, title: '', description: '', prodatDiagnostic: diagnostic }])
    expect(projected.applicationErrors[0]).toMatchObject({ ercCode: '40', fieldCode: '105', text: 'Anläggningen kan inte identifieras' })
    expect(isQualifiedProdatApplicationError(projected.applicationErrors[0])).toBe(true)
  })
  it('en kod utanför 100–110 blir intern granskning, aldrig en påhittad A903', () => {
    const wire = input(raw([...head(), ...body()]))
    expect(prodatApplicationDiagnostic('101', wire, wire.rawSegments, 'EDIEL-RULE:TEST', 0).kind).toBe('internal')
    expect(prodatApplicationDiagnostic('111', wire, wire.rawSegments, 'EDIEL-RULE:TEST', 0).kind).toBe('internal')
  })
})
