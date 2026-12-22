import {expect} from 'vitest'
import type {EdielRulebookIssue} from '@/lib/ediel/rulebook/rulebook'
import {projectProdatDiagnostics} from '@/lib/ediel/prodat/prodatDiagnosticProjection'

type NotedIssue = Pick<EdielRulebookIssue,'prodatDiagnostic'>&{severity:string;blocking?:boolean}

/** R44.5.6 R5.22, GR.01–GR.22: a wrong or missing grey field stays in the validation report as a
 * non-blocking warning and never becomes an application error in the answer. */
export function expectGreyNote(issues:readonly NotedIssue[],field:string,expected:Record<string,unknown>={}):void {
  const own=issues.filter(issue=>issue.prodatDiagnostic?.kind==='field'&&issue.prodatDiagnostic.fieldNumber===field)
  expect(own,`note for field ${field}`).toContainEqual(expect.objectContaining({severity:'warning',...expected}))
  expect(own.filter(issue=>issue.blocking||issue.severity==='error')).toEqual([])
  expect(projectProdatDiagnostics(issues as unknown as readonly EdielRulebookIssue[]).applicationErrors.filter(error=>error.fieldCode===field)).toEqual([])
}

/** The same note read back from the validation report stored on the received message. */
export function expectStoredGreyNote(report:unknown,field:string):void {
  const issues=(report as {canonicalRuntime?:{issues?:{severity?:string;prodatDiagnostic?:{fieldNumber?:string}}[]}}|null)?.canonicalRuntime?.issues??[]
  const own=issues.filter(issue=>issue.prodatDiagnostic?.fieldNumber===field)
  expect(own.length,`stored note for field ${field}`).toBeGreaterThan(0)
  expect(new Set(own.map(issue=>issue.severity))).toEqual(new Set(['warning']))
}
