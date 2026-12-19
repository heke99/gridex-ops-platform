import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { validateProdatPermissionMessage } from '@/lib/ediel/testing/prodatPermissionEngine'
import { evaluateIncomingSelectedProdatAck, selectedProdatAckFromPayload } from '@/lib/ediel/prodat/prodatIncomingSelectedAck'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'
import { prodatEscoPermissionData } from '@/lib/ediel/testing/tgtTestData.part-3'
import { resolveAndStoreProdatAperakErrors } from '@/lib/ediel/testing/aperakErrorRuleRegistry'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'

const writes = vi.hoisted(() => [] as { table: string; body: Record<string, unknown> }[])
vi.mock('@/lib/supabase/service', async () => {
  const { registryDatabase } = await import('./fixtures/prodat-ack-registry-db')
  return { supabaseService: { from: registryDatabase(writes, []) } }
})

const point = '735999888000000710'
const testData = prodatEscoPermissionData('8.2.1')
function z14(date: string, id = point) {
  const message = permissionAckMessage('Z14', 'S17', 'A74', null)
  message.raw_payload = message.raw_payload!.replaceAll('735123456789012345', id)
    .replace('B72', 'B71').replace('E19', 'E17')
    .replace("DTM+90:202610010000:203'", date)
  return message
}
const invalid = "DTM+90:202602300000:203'"

it('R14 holds conflicting LI in one LIN in either order without creating a 104', async () => {
  for (const refs of ["RFF+LI:A'RFF+LI:B'", "RFF+LI:B'RFF+LI:A'"]) {
    writes.length = 0
    const message = z14("DTM+90:202610010000:203'")
    message.raw_payload = message.raw_payload!.replace("RFF+LI:CASE?:A?+B??C'", refs)
    expect(message.raw_payload).toContain(refs)
    await expect(resolveAndStoreProdatAperakErrors({ message })).rejects.toThrow(/REVIEW_REQUIRED/)
    expect(writes).toEqual([])
  }
})

it('R16 8.2.1 renders only 42 with F302 and report date text for an impossible date', async () => {
  const message = z14(invalid)
  const { errors } = await resolveAndStoreProdatAperakErrors({ message, testData })
  expect(errors).toEqual([expect.objectContaining({ ercCode: '42', fieldCode: '302', text: expect.stringMatching(/rapportstartdatum/i) })])
  const { segments } = renderAperakEdiel({
    source: { id: message.id, messageFamily: 'PRODAT', messageCode: 'Z14', rawPayload: message.raw_payload!,
      messageReceivedAt: message.message_received_at },
    refs: { documentReference: 'DOC' }, externalReference: 'ACKDOC', transactionReference: 'ACKLINE',
    outcome: 'negative', applicationErrors: errors,
  })
  expect(segments.filter(s => s.startsWith('ERC+'))).toEqual(['ERC+42::260'])
  expect(segments.find(s => s.startsWith('FTX+'))).toMatch(/^FTX\+AAO\+\+302::260\+.*rapportstartdatum/i)
})
it.each(['', "DTM+90:202610010000:203'", invalid + invalid, "DTM+90:202610010000:203+X'"])('R16 holds absent, valid or ambiguous F302 without inventing 105 or 42 (%s)', async date => {
  writes.length = 0
  await expect(resolveAndStoreProdatAperakErrors({ message: z14(date), testData })).rejects.toThrow(/REVIEW_REQUIRED/)
  expect(writes).toEqual([])
})
it('R16 preserves prior object failure for another point', async () => {
  const { errors } = await resolveAndStoreProdatAperakErrors({ message: z14(invalid, '735123456789012345'), testData })
  expect(errors.some(e => e.fieldCode === '105')).toBe(true)
  expect(errors.some(e => e.fieldCode === '302')).toBe(false)
})

it.each(['A', 'B'])('R14 holds repeated LI before the administrative decision, second value %s', second => {
  const message = z14("DTM+90:202610010000:203'")
  message.raw_payload = message.raw_payload!.replace("RFF+LI:CASE?:A?+B??C'", "RFF+LI:A'RFF+LI:" + second + "'")
  const indices = tokenizeEdifact(message.raw_payload).segments.filter(t => t.raw.startsWith('RFF+LI:')).map(t => t.index)
  expect(indices).toHaveLength(2)
  const assessment = selectedProdatAckFromPayload(message.raw_payload)
  expect(assessment.disposition.kind).toBe('internal_review')
  expect(assessment.disposition.reasons).toContainEqual(expect.objectContaining({
    code: 'PRODAT_SELECTED_ACK_REFERENCE_UNQUALIFIED', reason: 'Repeated LI at segment indices ' + indices.join(','),
  }))
  expect(assessment.applicationErrors).toEqual([])
  expect(() => validateProdatPermissionMessage({ message })).toThrow(/REVIEW_REQUIRED/)
})

it('R14 separates LIN groups and records only indices from the affected group', () => {
  const prefix = "UNH+1+PRODAT:D:96A:UN'BGM+Z14'LIN+1'RFF+LI:ONE'LIN+2'RFF+LI:TWO'"
  const reasons = (wire: string) => selectedProdatAckFromPayload(wire).disposition.reasons
    .filter(reason => reason.sourceRule === 'T.02')
  expect(reasons(prefix)).toEqual([])
  const wire = prefix + "RFF+LI:THREE'UNT+8+1'"
  const indices = tokenizeEdifact(wire).segments.filter(t => t.raw.startsWith('RFF+LI:')).slice(1).map(t => t.index)
  expect(reasons(wire)).toEqual([expect.objectContaining({ reason: 'Repeated LI at segment indices ' + indices.join(',') })])
  expect(reasons(prefix + "UNT+7+1'UNH+2+UTILTS:D:96A:UN'LIN+1'RFF+LI:X'RFF+LI:Y'")).toEqual([])
})

// Exercise the action with prior history and TGT lookup isolated, using the real registry.
function backend() {
  const path = 'app/admin/ediel/actions.part-3.ts'
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const fn = file.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === 'resolveBackendAperakDecision')!
  const js = ts.transpileModule(fn.getText(file).replace(/^export /, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const deps = {
    validateProdatPermissionMessage, resolveAndStoreProdatAperakErrors,
    assertIncomingProdatEnergyProductReview: vi.fn(),
    resolveTgtTestDataForAckAction: async () => ({ testData, selectedRow: null }),
    resolveProdatPermissionContextForAck: async () => ({}),
    assertPriorPermissionContext: vi.fn(), createEdielMessageEvent: vi.fn(),
  }
  const run = new Function(...Object.keys(deps), js + ';return resolveBackendAperakDecision')(...Object.values(deps))
  return { run, deps }
}

it('R16 applies the real 8.2.1 diagnostic after the prior permission check', async () => {
  const { run, deps } = backend()
  const result = await run({ sourceMessage: z14(invalid), roleCode: 'esco', actorUserId: 'staff' })
  expect(deps.assertPriorPermissionContext).toHaveBeenCalledOnce()
  expect(result).toMatchObject({ outcome: 'negative', backendIssueCount: 1,
    applicationErrors: [{ ercCode: '42', fieldCode: '302' }] })
})

it('R16 cannot force a negative response with a valid date and a scenario label', async () => {
  const { run, deps } = backend()
  await expect(run({ sourceMessage: z14("DTM+90:202610010000:203'"), roleCode: 'esco' }))
    .rejects.toThrow(/REVIEW_REQUIRED/)
  expect(deps.createEdielMessageEvent).not.toHaveBeenCalled()
})

it('R16 does not use a test scenario to reject production traffic', async () => {
  const { run } = backend()
  const sourceMessage = { ...z14("DTM+90:202610010000:203'"), environment: 'production' }
  await expect(run({ sourceMessage, roleCode: 'esco' })).resolves.toMatchObject({ outcome: 'positive' })
})

it('R16 cannot bypass missing permission history or store a premature response', async () => {
  const { run, deps } = backend()
  writes.length = 0
  deps.assertPriorPermissionContext.mockImplementation(() => { throw new Error('history unavailable') })
  await expect(run({ sourceMessage: z14(invalid), roleCode: 'esco' })).rejects.toThrow('history unavailable')
  expect(deps.createEdielMessageEvent).not.toHaveBeenCalled()
  expect(writes).toEqual([])
})

it('R14 holds conflicting LI on the direct canonical field path', () => {
  const message = z14("DTM+90:202610010000:203'")
  message.raw_payload = message.raw_payload!.replace("RFF+LI:CASE?:A?+B??C'", "RFF+LI:A'RFF+LI:B'")
  const wire = tokenizeEdifact(message.raw_payload)
  const assessment = evaluateIncomingSelectedProdatAck({
    rawSegments: wire.segments.map(t => t.raw), una: wire.una, selectedFields: ['321', '323'],
  })
  expect(assessment.disposition.kind).toBe('internal_review')
  expect(assessment.disposition.reasons).toContainEqual(expect.objectContaining({ sourceRule: 'T.02' }))
})

it('R14 retains LI review evidence in the canonical validation report', () => {
  const parts = permissionAckObject('Z14', 'S17', 'A74', null)
  const li = parts.findIndex(part => part[0] === 'RFF' && part[1]?.[0] === 'LI')
  expect(li).toBeGreaterThan(0)
  parts.splice(li + 1, 0, ['RFF', ['LI', 'SECOND']])
  const message = permissionAckMessage('Z14', 'S17', 'A74', null, undefined, parts)
  const decision = resolveCanonicalRuntimeDecision(message)
  expect(decision.syntaxDecision, JSON.stringify(decision.issues.map(i => i.code))).toBe('accepted')
  const indices = tokenizeEdifact(message.raw_payload!).segments.filter(t => t.raw.startsWith('RFF+LI:')).map(t => t.index)
  expect(indices).toHaveLength(2)
  expect(decision.validationReport.prodatProcessingDisposition).toMatchObject({
    kind: 'internal_review',
    reasons: expect.arrayContaining([expect.objectContaining({
      sourceRule: 'T.02', reason: 'Repeated LI at segment indices ' + indices.join(','),
    })]),
  })
})
