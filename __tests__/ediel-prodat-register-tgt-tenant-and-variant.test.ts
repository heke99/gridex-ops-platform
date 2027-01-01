import { describe, expect, it } from 'vitest'
import { alphabets, msg, object } from './fixtures/prodat-prior-flow'
import { inferTgtTestCaseCodeForInboundTestData, scoreTgtTestDataForMessage } from '@/lib/ediel/testing/tgtAutoMatcher'
import type { EdielTgtDynamicTestDataSummary } from '@/lib/ediel/testing/tgtTestDataStore'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'
import { evaluateEdielTgtRun, getEdielTgtTestCaseByCode, matchesExpectedStep } from '@/lib/ediel/testing/tgtRegistry.part-4'
import type { EdielTgtExpectedStep } from '@/lib/ediel/testing/tgtRegistry'

const run = { id: 'register-run', company_id: 'company-a', test_suite: 'PRODAT', role_code: 'supplier',
  test_case_code: '1.2.5', created_at: '2026-09-01T00:00:00Z' } as EdielTestRunRow
const definition = getEdielTgtTestCaseByCode('PRODAT', 'supplier', '1.2.5')!
const row = (step: EdielTgtExpectedStep, overrides: Partial<EdielMessageRow> = {}): EdielMessageRow => ({
  id: `message-${step.stepNo}`, company_id: run.company_id, direction: step.direction,
  sender_ediel_id: step.direction === 'outbound' ? '54321' : '12345',
  receiver_ediel_id: step.direction === 'outbound' ? '12345' : '54321',
  related_message_id: step.family === 'PRODAT' ? null : step.stepNo <= 3 ? 'message-1' : 'message-4',
  message_family: step.family, message_code: step.code, ack_outcome: step.outcome ?? null,
  environment: 'test', test_flag: 1, status: step.actor === 'gridex' ? 'sent' : 'received',
  created_at: `2026-09-18T00:00:0${step.stepNo}Z`, ...overrides,
} as EdielMessageRow)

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
      const messages = steps.map(s => row(s, s === step ? { raw_payload }
        // The sent Z13 is checked against its own variant.
        : s.permissionVariant ? { raw_payload: msg('Z13', s.permissionVariant === 'VH' ? 'S18' : 'S17', 'TEST', undefined, alphabet).raw_payload } : {}))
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
