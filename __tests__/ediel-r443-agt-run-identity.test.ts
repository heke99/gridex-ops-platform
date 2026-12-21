import { beforeEach, expect, it, vi } from 'vitest'
import { createEdielTestRun } from '@/lib/ediel/db'
import type { CreateEdielTestRunInput } from '@/lib/ediel/types'
import { EDIEL_AGT_SUPPLIER_2026A_CASES } from '@/lib/ediel/testing/agtRegistry'
import { findRulebookTestCase, listRulebookTestCases } from '@/lib/ediel/rulebook/testCaseMatcher'

const calls = vi.hoisted(() => ({ rpc: vi.fn(), run: vi.fn(), step: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: calls.rpc,
    from(table: string) {
      if (table === 'ediel_test_runs') return { insert: calls.run }
      if (table === 'ediel_test_run_steps') return { insert: calls.step }
      throw Error(table)
    },
  },
}))

const input: CreateEdielTestRunInput = {
  actorUserId: 'actor', companyId: 'company', approvalVersion: 'AGT 2026A · display only',
  testSuite: 'PRODAT', roleCode: 'supplier', testCaseCode: 'L1', status: 'running',
}
beforeEach(() => {
  vi.resetAllMocks()
  calls.rpc.mockResolvedValue({ data: { id: 'snapshot', configuration_hash: 'hash' } })
  calls.run.mockImplementation(payload => ({
    select: () => ({ single: async () => ({ data: { ...payload, id: 'run' } }) }),
  }))
  calls.step.mockResolvedValue({ error: null })
})

it.each([
  ['L1','Z03',null], ['L2','Z04',null], ['L3','Z05',null], ['L4','Z06',null], ['L5','Z10',null],
  ['L7','Z09','2026A G'], ['UL1','S03',null], ['UL2','E66','KVART'], ['UL3','E66','SCH'],
  ['UL4','S02',null], ['UL6','E31','SCH'],
] as const)('binds %s to the supplier edition and expected responses before insertion', async (testCaseCode, code, variant) => {
  const utilts = testCaseCode.startsWith('UL')
  const testSuite = utilts ? 'UTILTS' : 'PRODAT'
  await createEdielTestRun({ ...input, testCaseCode, testSuite })
  expect(calls.run).toHaveBeenCalledTimes(1)
  expect(calls.run.mock.calls[0][0]).toMatchObject({
    company_id: 'company', configuration_snapshot_id: 'snapshot', configuration_hash: 'hash',
    approval_version: input.approvalVersion, rulebook_version: 'rulebook-2026A', environment_type: 'agt_test',
    role_code: 'supplier', message_family: testSuite, business_code: code, message_variant: variant,
  })
  const step = calls.step.mock.calls[0][0]
  expect(step).toMatchObject({
    test_run_id: 'run', company_id: 'company', status: 'pending', expected_family: testSuite,
    expected_code: code, expected_direction: ['L1','L7'].includes(testCaseCode) ? 'outbound' : 'inbound',
  })
  expect(JSON.parse(step.expected_ack)).toEqual({
    contrl: 'positive', aperak: utilts ? 'not_expected' : 'negative', utiltsErr: utilts ? 'negative' : 'not_expected',
  })
  expect(findRulebookTestCase(testCaseCode)?.subtype).toBe(variant)
})

it.each([{ testSuite: 'UTILTS' }, { messageFamily: 'UTILTS' }, { businessCode: 'Z04' }, { actorRole: 'esco' }, { roleCode: 'esco' }, { environmentType: 'tgt_test' }, { environmentType: 'production' } ] as const)(
  'blocks contradictory supplier identity %o before snapshot', async mismatch => {
    await expect(createEdielTestRun({ ...input, ...mismatch })).rejects.toThrow('agt_supplier_case_identity_mismatch')
    expect(calls.rpc).not.toHaveBeenCalled()
    expect(calls.run).not.toHaveBeenCalled()
  },
)

// Model only the setup_package predicate of canonical_bind_test_run_active_configuration
// (20260815095427). All rows already match the same tenant, suite, role and environment.
function activeUtiltsPackages(packages: string[]) {
  calls.run.mockImplementationOnce(payload => ({
    select: () => ({ single: async () => {
      const requested = payload.setup_package?.trim()
      const matches = packages.filter(key =>
        !requested || requested.toUpperCase() === payload.test_suite.toUpperCase() || key === requested)
      if (matches.length !== 1) {
        return { error: new Error(matches.length
          ? 'active_role_scoped_test_configuration_ambiguous'
          : 'active_role_scoped_test_configuration_required') }
      }
      return { data: { ...payload, id: 'run', setup_package: matches[0], configuration_snapshot_id: 'snapshot-' + matches[0] } }
    } }),
  }))
}

it.each([
  ['UL1', 'agt_ddq_utilts_s03', 'agt_ddq_utilts_s02'],
  ['UL4', 'agt_ddq_utilts_s02', 'agt_ddq_utilts_s03'],
] as const)('selects the exact %s snapshot with both supplier packages active', async (testCaseCode, expected, other) => {
  activeUtiltsPackages([other, expected])
  const run = await createEdielTestRun({ ...input, testSuite: 'UTILTS', testCaseCode })
  expect(run).toMatchObject({ setup_package: expected, configuration_snapshot_id: 'snapshot-' + expected })
  expect(calls.step).toHaveBeenCalledTimes(1)
})

it.each([
  ['UL1', 'agt_ddq_utilts_s02'],
  ['UL4', 'agt_ddq_utilts_s03'],
] as const)('does not bind %s to the only active package when it belongs to another code', async (testCaseCode, other) => {
  activeUtiltsPackages([other])
  await expect(createEdielTestRun({ ...input, testSuite: 'UTILTS', testCaseCode }))
    .rejects.toThrow('active_role_scoped_test_configuration_required')
  expect(calls.step).not.toHaveBeenCalled()
})

it('rejects an explicit S02 package on an S03 run before taking a snapshot', async () => {
  await expect(createEdielTestRun({
    ...input, testSuite: 'UTILTS', testCaseCode: 'UL1', setupPackage: 'agt_ddq_utilts_s02',
  })).rejects.toThrow('agt_supplier_case_identity_mismatch')
  expect(calls.rpc).not.toHaveBeenCalled()
  expect(calls.run).not.toHaveBeenCalled()
})

it('does not silently retry without required supplier identity columns', async () => {
  calls.run.mockReturnValueOnce({ select: () => ({ single: async () => ({ error: { code: '42703' } }) }) })
  await expect(createEdielTestRun(input)).rejects.toMatchObject({ code: '42703' })
  expect(calls.run).toHaveBeenCalledTimes(1)
  expect(calls.step).not.toHaveBeenCalled()
})
it('keeps the existing non-AGT edition and environment', async () => {
  await createEdielTestRun({ ...input, testCaseCode: 'other', environmentType: 'tgt_test' })
  expect(calls.run.mock.calls[0][0]).toMatchObject({ rulebook_version: input.approvalVersion, environment_type: 'tgt_test' })
  expect(calls.step).not.toHaveBeenCalled()
})

it('keeps every supplier run and expected step aligned with the portal edition', async () => {
  const registered = listRulebookTestCases().filter(c => c.role === 'supplier')
  expect(registered.map(c => c.testCaseCode)).toEqual(EDIEL_AGT_SUPPLIER_2026A_CASES.map(c => c.testCaseCode))
  for (const [index, original] of EDIEL_AGT_SUPPLIER_2026A_CASES.entries()) {
    await createEdielTestRun({ ...input, testSuite: original.suite, testCaseCode: original.testCaseCode })
    expect(calls.run.mock.calls[index][0]).toMatchObject({
      rulebook_version: `rulebook-${original.approvalVersion}`, role_code: original.roleCode,
      message_family: original.messageFamily, business_code: original.messageCode,
      message_variant: original.messageVariant,
    })
    expect(calls.run.mock.calls[index][0].expected_flow).toEqual(original.expectedSteps)
    expect(calls.step.mock.calls[index][0].name).toBe(original.title)
    expect(JSON.parse(calls.step.mock.calls[index][0].expected_ack)).toEqual({
      contrl: original.expectedResponses.includes('positive_contrl') ? 'positive' : 'not_expected',
      aperak: original.expectedResponses.includes('negative_aperak') ? 'negative' : 'not_expected',
      utiltsErr: original.expectedResponses.includes('negative_utilts') ? 'negative' : 'not_expected',
    })
  }
})
