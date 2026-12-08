// Environment gate for certified AGT/TGT UTILTS acknowledgement fixtures.
//
// The fixtures live under lib/ediel/testing and are never production rule
// authority. This module is the only approved runtime entry to them: a
// production message always keeps the canonical plan from
// runUtiltsRuntimeForMessage, and a test message only gets a fixture when its
// own company has an active test-environment run for exactly that test case.
import { listEdielTestRuns } from '@/lib/ediel/db'
import { applyUtiltsTestAckPlanOverride } from '@/lib/ediel/testing/utiltsAckOverrides'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsRuntimeAckPlan, UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'

type GatedMessage = Pick<EdielMessageRow, 'id' | 'company_id' | 'environment' | 'message_family'>

export type VerifiedUtiltsTestRun = Readonly<{
  testRunId: string
  companyId: string
  messageId: string
  testCaseCode: string
}>

const ACTIVE_TEST_RUN_STATUSES = new Set(['draft', 'running'])
// Only verifications issued below unlock a fixture; a copied or hand-built
// object with the same fields does not.
const issuedVerifications = new WeakSet<VerifiedUtiltsTestRun>()

function normalizeTestCaseCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return code.length > 0 ? code : null
}

/** Proves an active test-environment run of the message's own company for the
 * given test case. A production message returns null without any read. */
export async function verifyUtiltsTestRunForAckOverride(input: {
  message: GatedMessage
  testCaseCode?: string | null
}): Promise<VerifiedUtiltsTestRun | null> {
  const testCaseCode = normalizeTestCaseCode(input.testCaseCode)
  const companyId = input.message.company_id
  if (input.message.environment !== 'test' || input.message.message_family !== 'UTILTS' || !testCaseCode || !companyId) return null

  const runs = await listEdielTestRuns({ scope: 'tenant', companyId })
  const run = runs.find((row) => row.company_id === companyId
    && row.environment === 'test'
    && ACTIVE_TEST_RUN_STATUSES.has(String(row.status))
    && normalizeTestCaseCode(row.test_case_code) === testCaseCode)
  if (!run) return null

  const verified: VerifiedUtiltsTestRun = Object.freeze({ testRunId: run.id, companyId, messageId: input.message.id, testCaseCode })
  issuedVerifications.add(verified)
  return verified
}

function isVerifiedUtiltsTestRunFor(input: {
  message: GatedMessage
  testCaseCode?: string | null
  verifiedTestRun?: VerifiedUtiltsTestRun | null
}): boolean {
  const run = input.verifiedTestRun
  if (!run || !issuedVerifications.has(run) || input.message.environment !== 'test') return false
  return run.companyId === input.message.company_id
    && run.messageId === input.message.id
    && run.testCaseCode === normalizeTestCaseCode(input.testCaseCode)
}

/** Returns the canonical plan unless the message carries a verified test run. */
export function applyCertifiedUtiltsAckPolicy(params: {
  runtime: UtiltsRuntimeResult
  message: GatedMessage
  testCaseCode?: string | null
  verifiedTestRun?: VerifiedUtiltsTestRun | null
}): UtiltsRuntimeAckPlan {
  if (!isVerifiedUtiltsTestRunFor(params)) return params.runtime.ackPlan
  return applyUtiltsTestAckPlanOverride({ runtime: params.runtime, testCaseCode: normalizeTestCaseCode(params.testCaseCode) })
}

/** Verifies the test run and applies the gate in one step. */
export async function resolveCertifiedUtiltsAckPlan(params: {
  runtime: UtiltsRuntimeResult
  message: GatedMessage
  testCaseCode?: string | null
}): Promise<UtiltsRuntimeAckPlan> {
  const verifiedTestRun = await verifyUtiltsTestRunForAckOverride({ message: params.message, testCaseCode: params.testCaseCode })
  return applyCertifiedUtiltsAckPolicy({ ...params, verifiedTestRun })
}
