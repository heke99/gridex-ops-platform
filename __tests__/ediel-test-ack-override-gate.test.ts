// ediel-defect: A-TESTCENTER-ACK-PROD
// Certified AGT/TGT ACK overrides are test-centre fixtures. They may change a
// UTILTS ACK plan only for a test-environment message whose own company has an
// active run for exactly that test case; production must never reach them.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { applyCertifiedUtiltsAckPolicy, verifyUtiltsTestRunForAckOverride, type VerifiedUtiltsTestRun } from '@/lib/ediel/rulebook/utiltsAckPolicy'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({
  from: vi.fn(), select: vi.fn(), eq: vi.fn(), in: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))

const run = (overrides: Partial<EdielTestRunRow> = {}) =>
  ({ id: 'run-1', completed_at: null, is_stale: false, company_id: 'tenant-a', environment: 'test', status: 'running', test_suite: 'UTILTS', test_case_code: 'U3.2.1', ...overrides }) as EdielTestRunRow

function source(environment: 'test' | 'production', company = 'tenant-a'): EdielMessageRow {
  // A context field naming a test case must not unlock the fixture in production.
  return { ...energyHandoffMessage('2026-10-01', company, environment), parsed_payload: { testCaseCode: 'U3.2.1' } }
}

async function plan(message: EdielMessageRow, testCaseCode = 'U3.2.1') {
  const runtime = runUtiltsRuntimeForMessage(message, { referenceDate: '2026-10-01' })
  const verifiedTestRun = await verifyUtiltsTestRunForAckOverride({ message, testCaseCode })
  return { runtime, verifiedTestRun, ackPlan: applyCertifiedUtiltsAckPolicy({ runtime, message, testCaseCode, verifiedTestRun }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  io.from.mockReturnValue(io)
  io.select.mockReturnValue(io)
  io.eq.mockReturnValue(io)
  io.in.mockResolvedValue({ data: [run()], count: 1, error: null })
})

describe('test-centre UTILTS ACK override gate', () => {
  it('keeps the canonical plan for a production message and never looks for a test run', async () => {
    const { runtime, verifiedTestRun, ackPlan } = await plan(source('production'))
    expect(runtime.ackPlan).toMatchObject({ shouldSendAperak: true, aperakOutcome: 'positive' })
    expect(verifiedTestRun).toBeNull()
    expect(ackPlan).toBe(runtime.ackPlan)
    expect(io.from).not.toHaveBeenCalled()
  })

  it('applies the certified fixture only to a test message with its own active run for that case', async () => {
    const message = source('test')
    const { ackPlan } = await plan(message)
    expect(io.from).toHaveBeenCalledWith('ediel_test_runs')
    expect(io.select).toHaveBeenCalledWith(expect.any(String), { count: 'exact' })
    expect(io.eq).toHaveBeenCalledWith('company_id', 'tenant-a')
    expect(io.eq).toHaveBeenCalledWith('environment', 'test')
    expect(io.eq).toHaveBeenCalledWith('test_suite', 'UTILTS')
    expect(io.in).toHaveBeenCalledWith('status', ['draft', 'running'])
    expect(ackPlan).toMatchObject({ shouldSendAperak: true, aperakOutcome: 'negative', aperakApplicationErrors: [expect.objectContaining({ ercCode: '41', fieldCode: '512' })] })
  })

  it.each([
    ['no run', []],
    ['a different suite', [run({ test_suite: 'PRODAT' })]],
    ['two matching runs', [run(), run({ id: 'run-2', status: 'draft', test_case_code: ' u3.2.1 ' })]],
    ['a stale running case', [run({ is_stale: true })]],
    ['a draft already completed', [run({ status: 'draft', completed_at: '2026-01-01T10:00:00Z' })]],
    ['a finished run', [run({ status: 'passed' })]],
    ['a cancelled run', [run({ status: 'cancelled' })]],
    ['another test case', [run({ test_case_code: 'U3.1.1' })]],
    ['another company', [run({ company_id: 'tenant-b' })]],
    ['a production run', [run({ environment: 'production' })]],
  ])('keeps the canonical plan for a test message with %s', async (_label, runs) => {
    io.in.mockResolvedValue({ data: runs, count: runs.length, error: null })
    const { runtime, verifiedTestRun, ackPlan } = await plan(source('test'))
    expect(verifiedTestRun).toBeNull()
    expect(ackPlan).toBe(runtime.ackPlan)
  })

  it.each([null, 2])('keeps the canonical plan for one row with an incomplete count of %s', async count => {
    io.in.mockResolvedValue({ data: [run()], count, error: null })
    const { runtime, verifiedTestRun, ackPlan } = await plan(source('test'))
    expect(verifiedTestRun).toBeNull()
    expect(ackPlan).toBe(runtime.ackPlan)
  })

  it('binds a unique normalized case to its draft run even alongside unrelated cases', async () => {
    const draft = run({ id: 'draft-id', status: 'draft', test_case_code: ' u3.2.1 ' })
    io.in.mockResolvedValue({ data: [run({ test_case_code: 'U3.1.1' }), draft], count: 2, error: null })
    expect((await plan(source('test'))).verifiedTestRun?.testRunId).toBe('draft-id')
  })

  it('rejects a fabricated or foreign verification instead of trusting its fields', async () => {
    const message = source('test')
    const runtime = runUtiltsRuntimeForMessage(message, { referenceDate: '2026-10-01' })
    const forged = { testRunId: 'run-1', companyId: 'tenant-a', messageId: message.id, testCaseCode: 'U3.2.1' } as VerifiedUtiltsTestRun
    expect(applyCertifiedUtiltsAckPolicy({ runtime, message, testCaseCode: 'U3.2.1', verifiedTestRun: forged })).toBe(runtime.ackPlan)

    const issued = await verifyUtiltsTestRunForAckOverride({ message, testCaseCode: 'U3.2.1' })
    expect(issued).not.toBeNull()
    const other = { ...message, id: 'other-message' }
    expect(applyCertifiedUtiltsAckPolicy({ runtime, message: other, testCaseCode: 'U3.2.1', verifiedTestRun: issued })).toBe(runtime.ackPlan)
    expect(applyCertifiedUtiltsAckPolicy({ runtime, message: { ...message, environment: 'production' }, testCaseCode: 'U3.2.1', verifiedTestRun: issued })).toBe(runtime.ackPlan)
    expect(applyCertifiedUtiltsAckPolicy({ runtime, message, testCaseCode: 'U3.1.1', verifiedTestRun: issued })).toBe(runtime.ackPlan)
  })
})
