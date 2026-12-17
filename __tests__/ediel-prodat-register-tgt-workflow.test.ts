import { describe, expect, it } from 'vitest'
import { alphabets, msg, object } from './fixtures/prodat-prior-flow'
import { inferTgtTestCaseCodeForInboundTestData, scoreTgtTestDataForMessage } from '@/lib/ediel/testing/tgtAutoMatcher'
import type { EdielTgtDynamicTestDataSummary } from '@/lib/ediel/testing/tgtTestDataStore'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'
import {
  evaluateEdielTgtRun, getEdielTgtNextAction, getEdielTgtTestCaseByCode,
  getEdielTgtCoverageSummary, getEdielTgtTestCases, getFileEngineTestcaseTemplates,
  matchesExpectedStep, messageOutcome, pickBestStepCandidate, stepIssues, stepStatusRank,
} from '@/lib/ediel/testing/tgtRegistry.part-4'
import type { EdielTgtExpectedStep } from '@/lib/ediel/testing/tgtRegistry'

const run = { id: 'register-run', company_id: 'company-a', test_suite: 'PRODAT', role_code: 'supplier',
  test_case_code: '1.2.5', created_at: '2026-09-01T00:00:00Z' } as EdielTestRunRow
const definition = getEdielTgtTestCaseByCode('PRODAT', 'supplier', '1.2.5')!
const row = (step: EdielTgtExpectedStep, overrides: Partial<EdielMessageRow> = {}): EdielMessageRow => ({
  id: `message-${step.stepNo}`, company_id: run.company_id, direction: step.direction,
  message_family: step.family, message_code: step.code, ack_outcome: step.outcome ?? null,
  environment: 'test', test_flag: 1, status: step.actor === 'gridex' ? 'sent' : 'received',
  created_at: `2026-09-18T00:00:0${step.stepNo}Z`, ...overrides,
} as EdielMessageRow)

// These tests exercise the real run state machine around the two-register Z04D
// flow. They prove workflow transitions, not portal certification or wire validity.
describe('actual TGT workflow surrounding PRODAT register exchange', () => {
  it('resolves trimmed case codes only within the selected role and suite', () => {
    expect(getEdielTgtTestCaseByCode('PRODAT', 'supplier', ' 1.2.5 ')).toBe(definition)
    expect(getEdielTgtTestCaseByCode('PRODAT', 'esco', '1.2.5')).toBeNull()
    expect(getEdielTgtTestCaseByCode('UTILTS', 'supplier', '1.2.5')).toBeNull()
    const copy = getEdielTgtTestCases(); copy.pop()
    expect(getEdielTgtTestCases().length).toBe(copy.length + 1)
    expect(getFileEngineTestcaseTemplates()).toContainEqual(expect.objectContaining({ code: '1.2.5', suite: 'PRODAT' }))
  })
  it('keeps an unmapped run blocked rather than presenting empty steps as complete', () => {
    const result = evaluateEdielTgtRun({ ...run, test_case_code: 'unmapped' }, [])
    expect(result).toMatchObject({ definition: null, computedStatus: 'not_mapped', passedSteps: 0 })
    expect(getEdielTgtNextAction(result)).toMatchObject({ kind: 'not_mapped', canGenerateDraft: false, stepNo: null })
  })
  it('starts by creating Z03 and waits for a real portal response after it is sent', () => {
    const empty = evaluateEdielTgtRun(run, [])
    expect(empty.computedStatus).toBe('not_started')
    expect(getEdielTgtNextAction(empty)).toMatchObject({ kind: 'create_file', stepNo: 1, canGenerateDraft: true })
    const started = evaluateEdielTgtRun(run, [row(definition.expectedSteps[0])])
    expect(started).toMatchObject({ computedStatus: 'in_progress', passedSteps: 1 })
    expect(getEdielTgtNextAction(started)).toMatchObject({ kind: 'import_portal_file', stepNo: 2, canGenerateDraft: false })
  })
  it('never counts an unsent register message as a passed upload step', () => {
    const rows = definition.expectedSteps.map(step => row(step))
    rows[3] = row(definition.expectedSteps[3], { status: 'draft' })
    const result = evaluateEdielTgtRun(run, rows)
    expect(result.computedStatus).toBe('failed')
    expect(result.matches[3]).toMatchObject({ status: 'mismatch', issues: [expect.stringContaining('SMTP')] })
    expect(getEdielTgtNextAction(result)).toMatchObject({ kind: 'fix_mismatch', stepNo: 4, canGenerateDraft: true })
  })
  it('requires distinct messages for repeated acknowledgements and reports completion separately from portal approval', () => {
    const complete = definition.expectedSteps.map(step => row(step))
    const result = evaluateEdielTgtRun(run, complete)
    expect(result).toMatchObject({ computedStatus: 'passed', missingRequiredSteps: 0, passedSteps: 6 })
    expect(new Set(result.matches.map(match => match.message!.id)).size).toBe(6)
    expect(getEdielTgtNextAction(result)).toMatchObject({ kind: 'complete', description: expect.stringContaining('Edielportalens logg') })
    const oneAckMissing = evaluateEdielTgtRun(run, complete.filter(message => message.id !== 'message-5'))
    expect(oneAckMissing.missingRequiredSteps).toBe(1)
    expect(oneAckMissing.computedStatus).not.toBe('passed')
  })
  it('accepts an explicitly linked older message but excludes cancelled and unrelated evidence', () => {
    const older = row(definition.expectedSteps[0], { created_at: '2026-08-31T00:00:00Z' })
    const cancelled = row(definition.expectedSteps[3], { status: 'cancelled' })
    const unrelated = row(definition.expectedSteps[0], { id: 'unknown-family', message_family: 'UNKNOWN' as EdielMessageRow['message_family'] })
    expect(evaluateEdielTgtRun(run, [older, cancelled, unrelated]).passedSteps).toBe(0)
    const linked = evaluateEdielTgtRun(run, [older, cancelled, unrelated], { explicitMessageIds: [older.id] })
    expect(linked.passedSteps).toBe(1)
    expect(linked.matches[0].message?.id).toBe(older.id)
  })
  it('chooses sent evidence over a newer draft and the latest equal-ranked candidate without mutating inputs', () => {
    const step = definition.expectedSteps[0]
    const sent = row(step, { id: 'sent' })
    const draft = row(step, { id: 'draft', status: 'draft', created_at: '2026-09-19' })
    const latest = row(step, { id: 'latest', created_at: '2026-09-20' })
    const candidates = [draft, sent, latest]
    expect(pickBestStepCandidate(candidates, () => true)?.id).toBe('latest')
    expect(candidates).toEqual([draft, sent, latest])
    expect(pickBestStepCandidate(candidates, () => false)).toBeNull()
    expect(pickBestStepCandidate([draft, sent], message => matchesExpectedStep(message, step))).toBe(sent)
  })
  it.each([
    ['sent', 4], ['acknowledged', 4], ['validated', 4], ['failed', 3],
    ['queued', 2], ['prepared', 2], ['draft', 1], ['received', 0],
  ])('orders workflow status %s without treating ranking as success', (status, rank) => {
    expect(stepStatusRank(row(definition.expectedSteps[0], { status: status as EdielMessageRow['status'] }))).toBe(rank)
  })
  it('reports each incompatible direction, family, code and outcome', () => {
    const step = definition.expectedSteps[1]
    const bad = row(step, { direction: 'outbound', message_family: 'PRODAT', message_code: 'Z10', ack_outcome: 'negative' })
    expect(matchesExpectedStep(bad, step)).toBe(false)
    expect(stepIssues(bad, step)).toEqual(expect.arrayContaining([
      expect.stringContaining('riktning'), expect.stringContaining('familj'), expect.stringContaining('kod'), expect.stringContaining('outcome'),
    ]))
    for (const change of [{ direction: 'outbound' }, { message_family: 'PRODAT' }, { message_code: 'Z10' }, { ack_outcome: 'negative' }]) {
      expect(matchesExpectedStep(row(step, change as Partial<EdielMessageRow>), step)).toBe(false)
    }
  })
  it('honors explicit ACK outcomes before non-authoritative check summaries', () => {
    const step = definition.expectedSteps[1]
    expect(messageOutcome(row(step, { ack_outcome: 'negative', syntax_check_status: 'ok' }))).toBe('negative')
    expect(messageOutcome(row(step, { ack_outcome: null, parsed_payload: { ackOutcome: 'negative' }, syntax_check_status: 'ok' }))).toBe('negative')
    expect(messageOutcome(row(step, { ack_outcome: null, syntax_check_status: 'failed' }))).toBe('negative')
    expect(messageOutcome(row(step, { ack_outcome: null, functional_check_status: 'warning' }))).toBe('positive')
    expect(messageOutcome(row(step, { ack_outcome: null }))).toBeNull()
  })
  it('summarizes mapped and missing coverage without treating one green register run as all cases approved', () => {
    const passed = evaluateEdielTgtRun(run, definition.expectedSteps.map(step => row(step)))
    const empty = evaluateEdielTgtRun({ ...run, id: 'empty' }, [])
    const started = evaluateEdielTgtRun({ ...run, id: 'started' }, [row(definition.expectedSteps[0])])
    const unknown = evaluateEdielTgtRun({ ...run, id: 'unknown', test_case_code: 'unknown' }, [])
    expect(getEdielTgtCoverageSummary([passed, empty, started, unknown], [definition])).toMatchObject({
      totalRuns: 4, mappedRuns: 3, passedRuns: 1, failedRuns: 1, inProgressRuns: 1, notStartedRuns: 1, readyForFinalApproval: false,
    })
    expect(getEdielTgtCoverageSummary([passed], [definition]).readyForFinalApproval).toBe(true)
    expect(getEdielTgtCoverageSummary([], [definition])).toMatchObject({ coreCasesWithoutRuns: 1, readyForFinalApproval: false })
    expect(getEdielTgtCoverageSummary([passed]).readyForFinalApproval).toBe(false)
    expect(getEdielTgtCoverageSummary([], []).readyForFinalApproval).toBe(false)
  })
})

describe('TGT evidence is scoped to the test company before matching', () => {
  const valid = definition.expectedSteps.map(step => row(step))
  const testRun = { ...run, environment: 'test', environment_type: 'tgt_test' }

  it.each([
    { company_id: 'company-b' },
    { company_id: null },
    { company_id: undefined },
    { resolved_company_id: 'company-b' },
    { tenant_resolution_status: 'tenant_ambiguous' },
    { tenant_resolution_status: 'tenant_not_found' },
    { environment: 'production', test_flag: 0 },
    { environment: 'production', test_flag: 1 },
    { environment: 'test', test_flag: 0 },
    { environment: undefined },
    { test_flag: undefined },
  ] as const)('excludes unrelated evidence %# %j from both exact and mismatch paths', overrides => {
    const foreign = valid.map(message => ({ ...message, ...overrides })) as EdielMessageRow[]
    const linked = { explicitMessageIds: foreign.map(message => message.id) }
    const empty = evaluateEdielTgtRun(testRun, [])
    expect(evaluateEdielTgtRun(testRun, foreign)).toEqual(empty)
    expect(evaluateEdielTgtRun(testRun, foreign.map(message => ({
      ...message, created_at: '2026-08-01T00:00:00Z',
    })), linked)).toEqual(empty)
    const mixed = foreign.map(message => ({ ...message, id: 'foreign-' + message.id, created_at: '2026-09-20T00:00:00Z' }))
    const expected = evaluateEdielTgtRun(testRun, valid)
    expect(expected.computedStatus).toBe('passed')
    expect(evaluateEdielTgtRun(testRun, [...mixed, ...valid])).toEqual(expected)
    const almost = valid.slice(1)
    expect(evaluateEdielTgtRun(testRun, [...almost, ...mixed])).toEqual(evaluateEdielTgtRun(testRun, almost))
  })

  it.each([
    { environment: 'production' },
    { environment_type: 'production' },
    { environment: 'unknown' },
    { environment_type: 'unknown' },
    { company_id: '' },
    { company_id: ' ' },
  ])('does not count messages for an ineligible run %j', overrides => {
    const ineligible = { ...testRun, ...overrides }
    const messages = valid.map(message => ({ ...message, company_id: ineligible.company_id }))
    expect(evaluateEdielTgtRun(ineligible, messages)).toEqual(evaluateEdielTgtRun(ineligible, []))
  })

  it('retains resolved test messages for a legacy run without an environment type', () => {
    const resolved = valid.map(message => ({ ...message, resolved_company_id: run.company_id, tenant_resolution_status: 'tenant_resolved' }))
    expect(evaluateEdielTgtRun(run, resolved).computedStatus).toBe('passed')
  })

  it('uses explicit linkage only for the time exception on eligible originals', () => {
    const earlier = valid.map(message => ({ ...message, created_at: '2026-08-01T00:00:00Z' }))
    const linked = { explicitMessageIds: earlier.map(message => message.id) }
    expect(evaluateEdielTgtRun(testRun, earlier).passedSteps).toBe(0)
    expect(evaluateEdielTgtRun(testRun, earlier, linked).computedStatus).toBe('passed')
  })
})

describe('Z14 evidence follows F223 on every LIN independently of the APERAK outcome', () => {
  const cases = [
    ['E5', 'S17', 'negative'], ['E6', 'Z96', 'negative'],
    ['8.1.1', 'S17', 'positive'], ['8.1.2', 'Z96', 'positive'],
    ['8.1.3', 'S18', 'positive'], ['8.1.3', 'S17', 'positive'], ['8.2.1', 'S17', 'negative'],
  ] as const
  it.each(cases)('accepts only the expected variant for %s / %s / %s', (code, reason, outcome) => {
    const testRun = { ...run, role_code: 'esco', test_case_code: code } as EdielTestRunRow
    const steps = getEdielTgtTestCaseByCode('PRODAT', 'esco', code)!.expectedSteps
    const step = steps.find(s => s.code === 'Z14')!
    expect(steps.find(s => s.direction === 'outbound' && s.family === 'APERAK')?.outcome).toBe(outcome)
    for (const alphabet of alphabets) {
      const raw_payload = msg('Z14', reason, 'TEST', undefined, alphabet).raw_payload
      const messages = steps.map(s => row(s, s === step ? { raw_payload } : {}))
      expect(evaluateEdielTgtRun(testRun, messages).computedStatus).toBe('passed')
    }
    const mixed = msg('Z14', reason, 'TEST', [...object('Z14', 'S17'), ...object('Z14', 'Z96', 'SECOND', '2')])
    for (const raw_payload of [null, "FTX+Z14N'", mixed.raw_payload, msg('Z15').raw_payload,
      msg('Z14', reason === 'Z96' ? 'S17' : 'Z96').raw_payload]) {
      const evidence = row(step, { raw_payload })
      const evaluated = evaluateEdielTgtRun(testRun, [evidence], { explicitMessageIds: [evidence.id] })
      expect(evaluated.matches.find(m => m.step === step)).toMatchObject({ status: 'mismatch', issues: [expect.stringContaining('Z14')] })
    }
  })
  it('distinguishes DGI rejections from approvals despite misleading free text or source markers', () => {
    const infer = (message: EdielMessageRow, rawText: string, fallback?: string) =>
      inferTgtTestCaseCodeForInboundTestData({ message, rawText, fallback })
    const negative = msg('Z14', 'Z96')
    expect(infer(negative, '23-DGI-PRODAT')).toBe('E6')
    expect(infer(msg('Z14', 'S17'), '23-DGI-PRODAT Z14N')).toBe('E5')
    expect(infer(negative, '23-DGI-PRODAT', 'E5')).not.toBe('E5')
    expect(infer({ ...negative, raw_payload: null }, '23-DGI-PRODAT Z14N', 'E6')).toBe('AUTO')
    const source: EdielTgtDynamicTestDataSummary = {
      id: 'selection', testSuite: 'PRODAT', roleCode: 'esco', testCaseCode: 'E5', rawText: '8.1.2',
      title: 'Synthetic', sourceNote: '', updatedAt: '2026-09-18T00:00:00Z', updatedBy: null, parsedPayload: null,
    }
    expect(scoreTgtTestDataForMessage(negative, source)).toBe(-1)
    expect(scoreTgtTestDataForMessage(negative, { ...source, testCaseCode: 'E6' })).toBeGreaterThanOrEqual(0)
  })
})

it.each([['Z96', '8.1.2', 'E6'], ['S17', '8.1.1', 'E5']])('ignores a numeric note contradicting the original %s DGI case', (reason, note, expected) => {
  const message = msg('Z14', reason)
  expect(inferTgtTestCaseCodeForInboundTestData({ message, rawText: note })).toBe(expected)
  expect(inferTgtTestCaseCodeForInboundTestData({ message, rawText: '', fallback: note })).toBe(note)
})

it('does not use the first Z14 of multiple originals as unique evidence', () => {
  const step = getEdielTgtTestCaseByCode('PRODAT', 'esco', 'E6')!.expectedSteps[0]
  const first = msg('Z14', 'Z96').raw_payload!
  const second = msg('Z14', 'S17').raw_payload!
  const raw_payload = first.slice(0, first.indexOf('UNZ+')) + second.slice(second.indexOf('UNH+')).replace('UNZ+1+', 'UNZ+2+')
  expect(matchesExpectedStep(row(step, { raw_payload }), step)).toBe(false)
})

it('holds malformed Z14 instead of aborting the whole run', () => {
  const step = getEdielTgtTestCaseByCode('PRODAT', 'esco', 'E6')!.expectedSteps[0]
  expect(matchesExpectedStep(row(step, { raw_payload: "UNH+M+PRODAT'BGM+Z14+?" }), step)).toBe(false)
})

it('binds a Z14N simulation to its own test run, case and portal step even when explicitly linked', () => {
  const agt = { ...run, role_code: 'esco', test_case_code: 'E6', id: 'agt' } as EdielTestRunRow
  const tgt = { ...agt, id: 'tgt', test_case_code: '8.1.2' }
  const step = getEdielTgtTestCaseByCode('PRODAT', 'esco', 'E6')!.expectedSteps[0]
  const metadata = { mockOnly: true, testRunId: agt.id, testCaseCode: 'E6', stepNo: step.stepNo }
  const mock = row(step, {
    raw_payload: msg('Z14', 'Z96').raw_payload, mailbox: 'tgt-mock-portal',
    parsed_payload: metadata, validation_report: { mockOnly: true },
  })
  const link = { explicitMessageIds: [mock.id] }
  expect(evaluateEdielTgtRun(agt, [mock], link).matches[0].status).toBe('passed')
  expect(evaluateEdielTgtRun(tgt, [mock], link)).toEqual(evaluateEdielTgtRun(tgt, []))
  for (const parsed_payload of [{}, { ...metadata, testRunId: tgt.id }, { ...metadata, testCaseCode: '8.1.2' }, { ...metadata, stepNo: 4 }]) {
    expect(evaluateEdielTgtRun(agt, [{ ...mock, parsed_payload }], link)).toEqual(evaluateEdielTgtRun(agt, []))
  }
})
