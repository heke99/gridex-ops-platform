// ediel-defect: A-TESTCENTER-ACK-PROD
// Certified AGT/TGT ACK overrides are test-centre fixtures. They may change a
// UTILTS ACK plan only for a test-environment message whose own company has an
// active run for exactly that test case; production must never reach them.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { applyCertifiedUtiltsAckPolicy, verifyUtiltsTestRunForAckOverride, type VerifiedUtiltsTestRun } from '@/lib/ediel/rulebook/utiltsAckPolicy'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({ listEdielTestRuns: vi.fn() }))
vi.mock('@/lib/ediel/db', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/db')>(), listEdielTestRuns: io.listEdielTestRuns }))

const run = (overrides: Partial<EdielTestRunRow> = {}) =>
  ({ id: 'run-1', company_id: 'tenant-a', environment: 'test', status: 'running', test_suite: 'UTILTS', test_case_code: 'U3.2.1', ...overrides }) as EdielTestRunRow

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
  io.listEdielTestRuns.mockResolvedValue([run()])
})

describe('test-centre UTILTS ACK override gate', () => {
  it('keeps the canonical plan for a production message and never looks for a test run', async () => {
    const { runtime, verifiedTestRun, ackPlan } = await plan(source('production'))
    expect(runtime.ackPlan).toMatchObject({ shouldSendAperak: true, aperakOutcome: 'positive' })
    expect(verifiedTestRun).toBeNull()
    expect(ackPlan).toBe(runtime.ackPlan)
    expect(io.listEdielTestRuns).not.toHaveBeenCalled()
  })

  it('applies the certified fixture only to a test message with its own active run for that case', async () => {
    const message = source('test')
    const { ackPlan } = await plan(message)
    expect(io.listEdielTestRuns).toHaveBeenCalledWith({ scope: 'tenant', companyId: 'tenant-a' })
    expect(ackPlan).toMatchObject({ shouldSendAperak: true, aperakOutcome: 'negative', aperakApplicationErrors: [expect.objectContaining({ ercCode: '41', fieldCode: '512' })] })
  })

  it.each([
    ['no run', []],
    ['a finished run', [run({ status: 'passed' })]],
    ['a cancelled run', [run({ status: 'cancelled' })]],
    ['another test case', [run({ test_case_code: 'U3.1.1' })]],
    ['another company', [run({ company_id: 'tenant-b' })]],
    ['a production run', [run({ environment: 'production' })]],
  ])('keeps the canonical plan for a test message with %s', async (_label, runs) => {
    io.listEdielTestRuns.mockResolvedValue(runs)
    const { runtime, verifiedTestRun, ackPlan } = await plan(source('test'))
    expect(verifiedTestRun).toBeNull()
    expect(ackPlan).toBe(runtime.ackPlan)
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
