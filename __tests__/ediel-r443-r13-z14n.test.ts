// R44.3 prov_r44_3 R13 (290). Synthetic stored statuses only, no SMTP or external approval.
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'
import { evaluateEdielTgtRun, getEdielTgtNextAction } from '@/lib/ediel/testing/tgtRegistry'
import { runTgtAutopilotForRun } from '@/lib/ediel/testing/tgtAutopilot'
import { msg, prior } from './fixtures/prodat-prior-flow'

const db = vi.hoisted(() => ({
  listEdielTestRuns: vi.fn(), listEdielMessages: vi.fn(),
  listEdielTestRunMessages: vi.fn(), listEdielMessagesByIds: vi.fn(),
  attachEdielMessageToTestRun: vi.fn(), createEdielMessage: vi.fn(),
}))
vi.mock('@/lib/ediel/db', () => db)
const record = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: record } }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalOutboundMessage: () => { throw Error('unexpected write') } }))
vi.mock('@/lib/ediel/systemTestSettings', () => ({
  requireEdielSystemTestRuntimeContext: async () => { throw Error('TGT-utkastet är blockerat: offline') },
}))
vi.mock('@/lib/ediel/testing/tgtTestDataStore', () => ({ getEdielTgtDynamicTestDataForCase: vi.fn() }))
vi.mock('@/lib/ediel/testing/tgtEdifact', () => ({ buildEdielTgtDraft: vi.fn() }))

type Case = 'E6' | '8.1.2'
type Outcome = 'positive' | 'negative'
const companyId = '00000000-0000-4000-8000-000000000010'
const created = '2026-09-18T00:00:00.000Z'
function chain(code: Case) {
  const agt = code === 'E6'
  const run: EdielTestRunRow & { environment_type: string } = {
    id: 'run-' + code, company_id: companyId, test_suite: 'PRODAT', role_code: 'esco',
    test_case_code: code, environment: 'test', environment_type: agt ? 'agt_test' : 'tgt_test',
    status: 'running', created_at: created,
    title: null, approval_version: null, customer_id: null, site_id: null,
    metering_point_id: null, grid_owner_id: null, started_at: created, completed_at: null,
    failure_reason: null, notes: null, updated_at: created, created_by: null, updated_by: null,
  }
  const rows: EdielMessageRow[] = []
  function receipt(source: EdielMessageRow, family: 'CONTRL' | 'APERAK', outcome: Outcome): EdielMessageRow {
    const outbound = source.direction === 'inbound'
    return {
      id: source.id + '-' + family, company_id: companyId, environment: 'test', test_flag: 1,
      direction: outbound ? 'outbound' : 'inbound', status: outbound ? 'sent' : 'received',
      message_family: family, message_code: family, ack_outcome: outcome,
      sender_ediel_id: source.receiver_ediel_id, receiver_ediel_id: source.sender_ediel_id,
      related_message_id: source.id, original_message_code: source.message_code,
      created_at: new Date(Date.parse(source.created_at) + (family === 'CONTRL' ? 1000 : 2000)).toISOString(),
    } as EdielMessageRow
  }
  const ref = agt ? 'CASE-E6' : 'CASE-812'
  if (!agt) {
    const request = prior('Z13', ref, { id: 'request-' + code })
    rows.push(request, receipt(request, 'CONTRL', 'positive'), receipt(request, 'APERAK', 'positive'))
  }
  const original = { ...msg('Z14', 'Z96', ref), id: 'original-' + code }
  const contrl = receipt(original, 'CONTRL', 'positive')
  const aperak = receipt(original, 'APERAK', agt ? 'negative' : 'positive')
  rows.push(original, contrl, aperak)
  return { run, original, contrl, aperak, rows }
}

function inspect(run: EdielTestRunRow, rows: EdielMessageRow[], linked = rows) {
  const explicitMessageIds = linked.map(r => r.id)
  db.listEdielTestRuns.mockResolvedValue([run])
  db.listEdielMessages.mockResolvedValue(rows)
  db.listEdielTestRunMessages.mockResolvedValue(explicitMessageIds.map(ediel_message_id => ({ ediel_message_id })))
  db.listEdielMessagesByIds.mockResolvedValue(linked)
  const evaluation = evaluateEdielTgtRun(run, rows, { explicitMessageIds })
  return {
    evaluation, next: getEdielTgtNextAction(evaluation),
    autopilot: () => runTgtAutopilotForRun({ companyId, testRunId: run.id, actorUserId: 'offline' }),
  }
}
beforeEach(() => { vi.resetAllMocks(); record.mockResolvedValue({ data: {}, error: null }) })

for (const code of ['E6', '8.1.2'] as const) {
  const last = code === 'E6' ? 3 : 6
  const other = code === 'E6' ? '8.1.2' : 'E6'
  it(code + ' waits for its own Z14N, then requires both outbound receipts', async () => {
    const { run, rows, original, contrl, aperak } = chain(code)
    const begin = inspect(run, rows.slice(0, -3))
    expect(begin.next).toMatchObject({ kind: 'import_portal_file', stepNo: last - 2 })
    expect(await begin.autopilot()).toMatchObject({ action: 'waiting_for_portal_file', stepNo: last - 2 })
    expect(inspect(run, rows.slice(0, -2)).next).toMatchObject({ kind: 'create_file', stepNo: last - 1 })
    expect(inspect(run, rows.slice(0, -1)).next).toMatchObject({ kind: 'create_file', stepNo: last })
    const done = inspect(run, rows)
    expect(done.evaluation).toMatchObject({ computedStatus: 'passed', passedSteps: last, requiredSteps: last })
    expect(done.evaluation.matches.slice(-3).map(m => m.message?.id)).toEqual([original.id, contrl.id, aperak.id])
    expect(record).not.toHaveBeenCalled()
    expect(await done.autopilot()).toMatchObject({ action: 'complete', testRunId: run.id })
    expect(record).toHaveBeenCalledWith('canonical_record_actor_test_evidence', { p_command: expect.objectContaining({ company_id: companyId, test_run_id: run.id, test_case_code: code }) })
    expect(db.listEdielTestRunMessages).toHaveBeenLastCalledWith({ companyId, testRunId: run.id })
    expect(db.attachEdielMessageToTestRun).not.toHaveBeenCalled()
  })
  it(code + ' rejects the opposite APERAK outcome on its own original', () => {
    const { run, rows, aperak } = chain(code)
    aperak.ack_outcome = code === 'E6' ? 'positive' : 'negative'
    const result = inspect(run, rows)
    expect(result.evaluation.computedStatus).toBe('failed')
    expect(result.next).toMatchObject({ kind: 'fix_mismatch', stepNo: last })
  })
  it(code + ' rejects negative CONTRL even with the expected APERAK', () => {
    const { run, rows, contrl } = chain(code)
    contrl.ack_outcome = 'negative'
    expect(inspect(run, rows).next).toMatchObject({ kind: 'fix_mismatch', stepNo: last - 1 })
  })
  it(code + ' rejects explicitly linked evidence from another company', () => {
    const { run, rows, aperak } = chain(code)
    aperak.company_id = 'other-company'
    expect(inspect(run, rows).evaluation.missingRequiredSteps).toBe(1)
  })
  // Intended regressions. Neither a link nor tenant-wide recent history may substitute a foreign receipt.
  for (const linked of [true, false]) {
    it(code + ' rejects positive CONTRL for the other Z14N, linked=' + linked, async () => {
      const { run, rows, contrl } = chain(code)
      const foreign = chain(other).contrl
      const own = rows.filter(r => r.id !== contrl.id)
      const mixed = [...own, foreign]
      const result = inspect(run, mixed, linked ? mixed : own)
      expect.soft(result.evaluation.computedStatus).not.toBe('passed')
      expect.soft(result.evaluation.matches[last - 2].status).not.toBe('passed')
      expect((await result.autopilot()).action).not.toBe('complete')
    })
  }
  it(code + ' rejects an APERAK naming the wrong original despite the correct outcome', () => {
    const { run, rows, aperak } = chain(code)
    aperak.related_message_id = chain(other).original.id
    expect(inspect(run, rows).evaluation.computedStatus).not.toBe('passed')
  })
}

it.each(['E6','8.1.2'] as const)('rejects missing and contradictory original references on %s', code => {
  const { run, rows, aperak, original } = chain(code)
  aperak.related_message_id = null
  expect(inspect(run, rows).evaluation.computedStatus).not.toBe('passed')
  aperak.related_message_id = original.id
  aperak.original_message_code = 'Z13'
  expect(inspect(run, rows).evaluation.computedStatus).not.toBe('passed')
  aperak.original_message_code = 'Z14'
  aperak.receiver_ediel_id = '99999'
  expect(inspect(run, rows).evaluation.computedStatus).not.toBe('passed')
})

it('does not replace a linked Z14N with a newer complete exchange from a different run', () => {
  const { run, rows, original } = chain('E6')
  const later = chain('E6').rows
  for (const row of later) {
    row.id += '-other'
    row.created_at = '2026-10-19T13:00:00Z'
    if (row.related_message_id) row.related_message_id += '-other'
  }
  expect(inspect(run, [original, ...later], [original]).evaluation.computedStatus).not.toBe('passed')
  expect(inspect(run, [...rows, ...later], rows).evaluation.matches[0].message?.id).toBe(original.id)
})

it.each(['E6','8.1.2'] as const)('does not complete %s on a different run without its own linked original', async code => {
  const { run, rows } = chain(code)
  const other = { ...run, id: run.id + '-other' }
  const empty = inspect(other, rows, [])
  expect(empty.evaluation.computedStatus).not.toBe('passed')
  expect((await empty.autopilot()).action).not.toBe('complete')
  expect(inspect(other, rows, rows.slice(-2)).evaluation.computedStatus).not.toBe('passed')
  expect(inspect(run, rows).evaluation.computedStatus).toBe('passed')
})

it.each(['sender_ediel_id', 'receiver_ediel_id'] as const)('requires both parties for real receipt evidence, missing %s', field => {
  const { run, rows, aperak } = chain('E6')
  aperak[field] = null
  expect(inspect(run, rows).evaluation.computedStatus).not.toBe('passed')
})
