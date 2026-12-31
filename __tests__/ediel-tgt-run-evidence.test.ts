// Ett komplett systemtest sparas som maskinbevis genom databasens egen kontroll. Simulerade svar gör det aldrig.
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielTgtRunEvaluation } from '@/lib/ediel/testing/tgtRegistry'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
import { recordTgtRunEvidence } from '@/lib/ediel/testing/tgtRunEvidence'

const evaluation = (change: Record<string, unknown> = {}, message: Record<string, unknown> = {}) => ({
  testRun: { id: 'run', company_id: 'a', status: 'running', test_case_code: '1.2.1', ...(change.testRun as object) },
  matches: [{ message: { id: 'm2', ...message } }, { message: { id: 'm1' } }, { message: null }], computedStatus: 'passed', definitionChanged: false, ...change,
  ...(change.testRun ? { testRun: { id: 'run', company_id: 'a', status: 'running', test_case_code: '1.2.1', ...(change.testRun as object) } } : {}),
}) as unknown as EdielTgtRunEvaluation
beforeEach(() => { rpc.mockReset().mockResolvedValue({ error: null }); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

it('ett komplett prov skickas till databasens kontroll med bolag, körning och person', async () => {
  expect(await recordTgtRunEvidence(evaluation(), 'person')).toEqual({ recorded: true, reason: null })
  expect(rpc).toHaveBeenCalledExactlyOnceWith('canonical_record_actor_test_evidence', { p_command: {
    company_id: 'a', test_run_id: 'run', test_case_code: '1.2.1', actor_user_id: 'person', idempotency_key: 'machine-evidence:run:1.2.1:m1,m2' } })
})
it.each([[{ computedStatus: 'in_progress' }], [{ definitionChanged: true }], [{ testRun: { status: 'cancelled' } }], [{ testRun: { status: 'failed' } }], [{ testRun: { company_id: null } }]])('%j sparas inte', async (change) => {
  expect((await recordTgtRunEvidence(evaluation(change), 'person')).recorded).toBe(false)
  expect(rpc).not.toHaveBeenCalled()
})
it.each([{ mailbox: 'tgt-mock-portal' }, { parsed_payload: { mockOnly: true } }, { validation_report: { mockOnly: true } }])('simulerat svar %j sparas inte', async (message) => {
  const outcome = await recordTgtRunEvidence(evaluation({}, message), 'person')
  expect(outcome.recorded).toBe(false); expect(outcome.reason).toContain('simulerade')
  expect(rpc).not.toHaveBeenCalled()
})
it('databasens nej blir ett begripligt besked utan tekniska koder', async () => {
  rpc.mockResolvedValue({ error: { message: 'run_snapshot_is_not_current_active_test_configuration' } })
  expect(await recordTgtRunEvidence(evaluation(), 'person')).toEqual({ recorded: false, reason: 'Testinställningarna har ändrats sedan provet startades. Starta ett nytt prov.' })
})
