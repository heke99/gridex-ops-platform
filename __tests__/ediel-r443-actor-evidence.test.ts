import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { ACTOR_TEST_CASES } from '@/lib/ediel/actorTesting'
import { buildActorTestingEvidencePackage, renderActorTestingEvidenceCsv, renderActorTestingEvidencePdf, runActorTestAutomation, syncActorTestingForMessage, syncActorTestResultFromExistingMessages, syncAllActorTestsForCompany } from '@/lib/ediel/actorTestingEngine'
const port = vi.hoisted(() => ({
  create: vi.fn(),
  respond: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  messages: vi.fn(),
  links: vi.fn(),
  attach: vi.fn(),
  event: vi.fn(),
}))
vi.mock('@/lib/tenant/scope', () => ({ isMissingRelationError: () => false }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc, from: port.from } }))
vi.mock('@/lib/ediel/testing/agtEngine', () => ({ createEdielSupplierAgtResponsesForInbound: port.respond }))
vi.mock('@/lib/ediel/testing/startTestRun', () => ({ startEdielTestRun: port.create }))
vi.mock('@/lib/ediel/db', () => ({
  createEdielTestRun: port.create,
  attachEdielMessageToTestRun: port.attach,
  createEdielMessageEvent: port.event,
  listEdielTestRunMessages: port.links,
  listEdielMessagesByIds: port.messages,
}))
const base = {
  sender_ediel_id: 'actor',
  receiver_ediel_id: 'portal',
  company_id: 'A',
  environment: 'test',
  test_flag: 1,
  created_at: '2026-12-19T13:00:00Z',
  message_received_at: null,
  status: 'sent',
  direction: 'outbound',
  related_message_id: 'source',
}
const input = { actorUserId: 'operator', companyId: 'A', testKey: 'L2', autoRespond: false, autoSend: false }
const original = {
  ...base,
  message_received_at: base.created_at,
  sender_ediel_id: 'portal',
  receiver_ediel_id: 'actor',
  id: 'source',
  direction: 'inbound',
  message_family: 'PRODAT',
  message_code: 'Z04',
  status: 'received',
  related_message_id: null,
}
const c = { ...base, id: 'c', message_family: 'CONTRL', ack_outcome: 'positive' }
const a = { ...base, id: 'a', message_family: 'APERAK', ack_outcome: 'negative' }
function given(messages: unknown[]) {
  port.messages.mockResolvedValue(messages)
  port.links.mockResolvedValue(
    messages.map((row) => ({
      ediel_message_id: (row as { id: string }).id,
      company_id: 'A',
      test_run_id: 'run',
    })),
  )
}
let caseCode = 'L2'
function currentRun() {
  const family = caseCode === 'UL1' ? 'UTILTS' : 'PRODAT'
  return {
    id: 'run', company_id: 'A', test_case_code: caseCode, test_suite: family,
    role_code: 'supplier', actor_role: 'supplier', status: 'running', is_stale: false,
    approval_version: '2026A', rulebook_version: 'rulebook-2026A',
    setup_package: family === 'UTILTS' ? 'agt_ddq_utilts_s03' : 'agt_ddq_prodat_l',
    message_family: family, business_code: caseCode === 'L1' ? 'Z03' : caseCode === 'UL1' ? 'S03' : 'Z04',
    message_variant: null, environment: 'test', environment_type: 'agt_test',
    configuration_snapshot_id: 'snapshot', configuration_hash: 'hash',
    started_at: '2026-12-19T12:00:00Z', created_at: '2026-12-19T12:00:00Z',
  }
}
let candidates: Record<string, unknown>[] | undefined
let results: Record<string, unknown>[]
beforeEach(() => {
  caseCode = 'L2'
  candidates = undefined
  results = []
  vi.resetAllMocks()
  port.rpc.mockResolvedValue({ data: {}, error: null })
  port.from.mockImplementation((table) => {
    let rows: Record<string, unknown>[] = table === 'ediel_test_runs'
      ? candidates ?? [currentRun()] : table === 'companies' ? [{ id: 'A' }] : table === 'actor_test_results' ? results : []
    return {
      select() {
        return this
      },
      eq(key: string, value: unknown) {
        rows = rows.filter(row => row[key] === value)
        return this
      },
      in(key: string, values: unknown[]) {
        rows = rows.filter(row => values.includes(row[key]))
        return this
      },
      limit(size: number) {
        rows = rows.slice(0, size)
        return this
      },
      order() {
        return this
      },
      then(resolve: (result: unknown) => void) {
        resolve({ data: rows, error: null })
      },
      maybeSingle() {
        return { data: rows[0] ?? null, error: null }
      },
    }
  })
})
it('passes a complete L2 chain to the canonical evidence check', async () => {
  given([original, c, a])
  await syncActorTestResultFromExistingMessages(input)
  expect(port.rpc).toHaveBeenCalledWith('canonical_record_actor_test_evidence', {
    p_command: expect.objectContaining({
      company_id: 'A',
      test_run_id: 'run',
      contrl_message_id: 'c',
      aperak_message_id: 'a',
    }),
  })
})
it.each([
  ['missing APERAK', [original, c]],
  ['wrong direction', [original, c, { ...a, direction: 'inbound' }]],
  ['production', [original, c, { ...a, environment: 'production', test_flag: 0 }]],
  ['contradictory CONTRL', [original, c, { ...c, id: 'contra', ack_outcome: 'negative' }, a]],
  ['unknown additional CONTRL', [original, c, { ...c, id: 'contra', ack_outcome: null }, a]],
  ['wrong sender on additional CONTRL', [original, c, { ...c, id: 'contra', sender_ediel_id: 'other' }, a]],
  ['contradictory APERAK', [original, c, a, { ...a, id: 'a2', ack_outcome: 'positive' }]],
  ['negative CONTRL', [original, { ...c, ack_outcome: 'negative' }, a]],
  ['positive APERAK', [original, c, { ...a, ack_outcome: 'positive' }]],
  [
    'unrelated APERAK',
    [
      { ...original, transaction_reference: 'common' },
      c,
      { ...a, related_message_id: 'other', external_reference: 'common' },
    ],
  ],
  ['previous run', [original, c, { ...a, created_at: '2026-12-18T13:00:00Z' }]],
  ['draft', [original, c, { ...a, status: 'draft' }]],
  ['foreign tenant', [original, c, { ...a, company_id: 'B' }]],
  ['duplicate', [original, c, a, { ...a, id: 'a2' }]],
  ['missing flag', [original, c, { ...a, test_flag: 0 }]],
  ['wrong recipient', [original, c, { ...a, receiver_ediel_id: 'elsewhere' }]],
  ['cancelled original', [{ ...original, status: 'cancelled' }, c, a]],
  ['failed original', [{ ...original, status: 'failed' }, c, a]],
  ['late import of previous original', [{ ...original, message_received_at: '2026-12-19T12:59:59.999999+01:00' }, c, a]],
  ['no receipt instant', [{ ...original, message_received_at: null }, c, a]],
  ['invalid time', [original, c, { ...a, created_at: 'invalid' }]],
  ['ambiguous original', [original, { ...original, id: 'o2' }, c, a]],
] as const)('keeps L2 pending for %s', async (_, rows) => {
  given([...rows])
  const result = await syncActorTestResultFromExistingMessages(input)
  expect(port.rpc.mock.calls.map(([name]) => name)).toEqual(['canonical_project_actor_test_result_state'])
  expect(result.status).toBe('running')
})

it('ignores a draft preceding an accepted receipt', async () => {
  given([original, { ...c, id: 'draft', status: 'draft' }, { ...c, status: 'provider_accepted' }, a])
  const result = await syncActorTestResultFromExistingMessages(input)
  expect(result.status).toBe('passed')
  expect(port.rpc.mock.calls[0][1].p_command.contrl_message_id).toBe('c')
})
it('requires a link to this run even if an ID and references match', async () => {
  given([original, c, a])
  port.links.mockResolvedValue(
    [original, c, a].map((m) => ({
      ediel_message_id: m.id,
      company_id: 'A',
      test_run_id: m.id === 'a' ? 'other' : 'run',
    })),
  )
  expect((await syncActorTestResultFromExistingMessages(input)).status).toBe('running')
})
const outbound = {
  ...base,
  id: 'source',
  message_family: 'PRODAT',
  message_code: 'Z03',
  related_message_id: null,
}
const inbound = {
  message_received_at: base.created_at,
  direction: 'inbound',
  status: 'received',
  receiver_ediel_id: 'actor',
  sender_ediel_id: 'portal',
}
it.each([
  ['complete', {}, 'passed'],
  ['cancelled receipt', { status: 'cancelled' }, 'running'],
  ['prior receipt', { message_received_at: '2026-12-19T11:59:59.999999Z' }, 'running'],
  ['missing receipt time', { message_received_at: null }, 'running'],
  ['failed receipt', { status: 'failed' }, 'running'],
  ['guessed negative', { ack_outcome: null, raw_payload: "ERC+40'" }, 'running'],
  ['unrelated', { related_message_id: 'other', external_reference: 'source' }, 'running'],
  ['wrong direction', { direction: 'outbound' }, 'running'],
] as const)('checks L1 receipts for %s', async (_, patch, expected) => {
  caseCode = 'L1'
  given([outbound, { ...c, ...inbound }, { ...a, ...inbound, ...patch }])
  expect((await syncActorTestResultFromExistingMessages({ ...input, testKey: caseCode })).status).toBe(
    expected,
  )
})
it.each([
  ['err', 'passed'],
  ['source', 'running'],
  ['other', 'running'],
] as const)('checks final UL1 APERAK against %s', async (related, expected) => {
  caseCode = 'UL1'
  given([
    { ...original, message_family: 'UTILTS', message_code: 'S03' },
    c,
    { ...base, id: 'err', message_family: 'UTILTS_ERR' },
    { ...a, ...inbound, related_message_id: related },
  ])
  expect((await syncActorTestResultFromExistingMessages({ ...input, testKey: caseCode })).status).toBe(
    expected,
  )
})

it.each([
  { rulebook_version: 'rulebook-2025B' }, { rulebook_version: null }, { is_stale: true },
  { environment_type: 'tgt_test' }, { environment: 'production' }, { actor_role: 'energy_service_company' },
  { message_family: 'UTILTS' }, { business_code: 'Z09' },
])('skips an incompatible newer run before limiting %j', async patch => {
  candidates = [{ ...currentRun(), id: 'old', ...patch }, { ...currentRun(), approval_version: 'AGT 2026A · L2' }]
  given([original, c, a])
  expect((await syncActorTestResultFromExistingMessages(input)).status).toBe('passed')
  expect(port.attach).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run', edielMessageId: 'source' }))
  expect(port.create).not.toHaveBeenCalled()
})

it.each([
  { approval_version: '2025B' }, { configuration_snapshot_id: null }, { configuration_hash: '' },
  { message_variant: 'SCH' },
])('refuses an incompatible selected run before automatic attachment %j', async patch => {
  caseCode = 'UL1'
  candidates = [{ ...currentRun(), ...patch }]
  await expect(syncActorTestingForMessage({
    actorUserId: 'operator', edielMessage: { ...original, message_family: 'UTILTS', message_code: 'S03' } as unknown as EdielMessageRow,
  })).rejects.toThrow('agt_run_scope_mismatch')
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.respond).not.toHaveBeenCalled()
  expect(port.create).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it.each([
  { created_at: '2026-12-19T11:59:59.999999Z' },
  { created_at: '2027-02-29T13:00:00Z' },
  { message_received_at: '2026-12-19T12:59:59.999999+01:00' },
  { message_received_at: null },
  { message_received_at: '2027-02-29T13:00:00Z' },
  { message_received_at: '2026-12-19T13:00:00' },
])('refuses an older or undated original before linking to the selected run %j', async patch => {
  const message = { ...original, ...patch } as unknown as EdielMessageRow
  await expect(syncActorTestingForMessage({ actorUserId: 'operator', edielMessage: message })).resolves.toBeNull()
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.respond).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it('starts clean when only an obsolete machine edition exists', async () => {
  candidates = [{ ...currentRun(), id: 'old', rulebook_version: null }]
  results = [{ company_id: 'A', test_key: 'L2', ediel_test_run_id: 'old', raw_payload: 'prior original' }]
  port.create.mockResolvedValue(currentRun())
  given([])
  // Uppdatering av resultat startar aldrig ett test. Det gör bara den som väljer att starta.
  await expect(syncActorTestResultFromExistingMessages(input)).resolves.toMatchObject({ result: null, status: 'not_started' })
  expect(port.create).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
  port.create.mockImplementation(async () => { candidates = [currentRun()]; return currentRun() })
  const outcome = await runActorTestAutomation(input)
  expect(outcome.syncedStatus).toBe('running')
  expect(port.create).toHaveBeenCalledOnce()
  expect(port.links).toHaveBeenCalledWith({ companyId: 'A', testRunId: 'run' })
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.rpc).toHaveBeenCalledWith('canonical_project_actor_test_result_state', {
    p_command: expect.objectContaining({ raw_payload: null }),
  })
})

it.each(['absent', 'obsolete', 'stale'])('does not start a run from an inbound original when the run is %s', async mode => {
  candidates = mode === 'absent' ? [] : [{
    ...currentRun(), id: 'old', rulebook_version: mode === 'obsolete' ? null : 'rulebook-2026A', is_stale: mode === 'stale',
  }]
  port.create.mockResolvedValue({ ...currentRun(), started_at: '2026-12-19T13:00:00.000001Z' })
  const incoming = { actorUserId: 'operator', edielMessage: original as unknown as EdielMessageRow }
  await expect(syncActorTestingForMessage(incoming)).resolves.toBeNull()
  expect(port.create).not.toHaveBeenCalled()
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.respond).not.toHaveBeenCalled()
  expect(port.event).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it('attaches an incoming original at the exact start of an active run', async () => {
  candidates = [{ ...currentRun(), started_at: original.created_at }]
  given([original])
  const result = await syncActorTestingForMessage({
    actorUserId: 'operator', edielMessage: original as unknown as EdielMessageRow,
    autoRespond: false, autoSend: false,
  })
  expect(result).toMatchObject({ companyId: 'A', testKey: 'L2', status: 'running' })
  expect(port.attach).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run', edielMessageId: 'source' }))
  expect(port.create).not.toHaveBeenCalled()
})

const arrival = { actorUserId: 'operator', edielMessage: original as unknown as EdielMessageRow, autoRespond: false, autoSend: false }

it('uses the selected active admin run even with a later actor module run', async () => {
  candidates = [
    { ...currentRun(), id: 'other', approval_version: 'AGT 2026A · L2', created_at: '2026-12-19T12:01:00Z' },
    currentRun(),
  ]
  given([original])
  await syncActorTestingForMessage({ ...arrival, explicitTestRunId: 'run' })
  expect(port.attach).toHaveBeenCalledOnce()
  expect(port.attach).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run' }))
})

it.each(['cancelled', 'failed', 'passed', 'running'])('never falls back to the predecessor of a %s successor', async status => {
  candidates = [
    { ...currentRun(), id: 'newer', status, created_at: '2026-12-19T12:01:00Z' },
    currentRun(),
  ]
  given([original])
  expect(await syncActorTestingForMessage({ ...arrival, explicitTestRunId: 'run' })).toBeNull()
  if (status !== 'running') expect(await syncActorTestingForMessage(arrival)).toBeNull()
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.create).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it('holds ambiguous simultaneous runs without selecting by storage order', async () => {
  candidates = [currentRun(), { ...currentRun(), id: 'other' }]
  given([original])
  expect(await syncActorTestingForMessage(arrival)).toBeNull()
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it.each([true, false])('never returns another run’s projected result after a write, complete=%s', async complete => {
  given(complete ? [original, c, a] : [original])
  results = [{ company_id: 'A', test_key: 'L2', ediel_test_run_id: 'other', raw_payload: 'other run' }]
  expect((await syncActorTestResultFromExistingMessages(input)).result).toBeNull()
  results = [{ company_id: 'A', test_key: 'L2', ediel_test_run_id: 'run' }]
  expect((await syncActorTestResultFromExistingMessages(input)).result?.ediel_test_run_id).toBe('run')
})

it('rejects a mismatched explicit case before attaching a file to a run', async () => {
  candidates = [currentRun()]
  given([original])
  const message = { ...arrival.edielMessage, message_code: 'Z05' }
  await expect(syncActorTestingForMessage({
    ...arrival, edielMessage: message, explicitTestCaseCode: 'L2', autoRespond: true,
  })).resolves.toBeNull()
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.event).not.toHaveBeenCalled()
  expect(port.respond).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it.each(['agt_ddq_utilts_s02', 'UTILTS', null, ''])(
  'never reuses an older S03 run behind a newer UL1 with package %j',
  async setup_package => {
    caseCode = 'UL1'
    const latest = { ...currentRun(), id: 'later', created_at: '2026-12-19T12:01:00Z', setup_package }
    candidates = [latest, currentRun()]
    const message = { ...original, message_family: 'UTILTS', message_code: 'S03' }
    given([message])
    const incoming = { actorUserId: 'operator', edielMessage: message as unknown as EdielMessageRow, autoSend: false }
    await expect(syncActorTestingForMessage(incoming)).rejects.toThrow('agt_run_scope_mismatch')
    await expect(syncActorTestingForMessage({ ...incoming, explicitTestRunId: latest.id }))
      .rejects.toThrow('agt_run_scope_mismatch')
    await expect(syncActorTestingForMessage({ ...incoming, explicitTestRunId: 'run' })).resolves.toBeNull()
    await expect(syncActorTestResultFromExistingMessages({ ...input, testKey: caseCode }))
      .rejects.toThrow('agt_run_scope_mismatch')
    for (const effect of [port.create, port.links, port.messages, port.attach, port.respond, port.rpc]) {
      expect(effect).not.toHaveBeenCalled()
    }
  },
)

it('rejects a newly returned S02 snapshot for UL1 before reading evidence', async () => {
  caseCode = 'UL1'
  candidates = []
  port.create.mockResolvedValue({ ...currentRun(), setup_package: 'agt_ddq_utilts_s02' })
  await expect(runActorTestAutomation({ ...input, testKey: caseCode }))
    .rejects.toThrow('agt_run_scope_mismatch')
  expect(port.create).toHaveBeenCalledOnce()
  expect(port.links).not.toHaveBeenCalled()
  expect(port.attach).not.toHaveBeenCalled()
  expect(port.rpc).not.toHaveBeenCalled()
})

it('links the current S03 run even when an older UL1 used an incompatible package', async () => {
  caseCode = 'UL1'
  candidates = [currentRun(), { ...currentRun(), id: 'older', created_at: '2026-12-19T11:59:00Z', setup_package: 'agt_ddq_utilts_s02' }]
  const message = { ...original, message_family: 'UTILTS', message_code: 'S03' }
  given([message])
  await expect(syncActorTestingForMessage({ ...arrival, edielMessage: message as unknown as EdielMessageRow }))
    .resolves.toMatchObject({ companyId: 'A', testKey: 'UL1', status: 'running' })
  expect(port.attach).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run', edielMessageId: 'source' }))
  expect(port.create).not.toHaveBeenCalled()
})

it.each([
  { is_stale: true }, { is_stale: null }, { status: 'cancelled' },
  { completed_at: '2026-12-19T12:02:00Z' },
])('holds automatic and explicit UL1 after an inactive successor %j', async patch => {
  caseCode = 'UL1'
  candidates = [
    { ...currentRun(), id: 'later', created_at: '2026-12-19T12:00:00.000001Z', ...patch },
    currentRun(),
  ]
  const message = { ...original, message_family: 'UTILTS', message_code: 'S03' }
  given([message])
  const incoming = { actorUserId: 'operator', edielMessage: message as unknown as EdielMessageRow }
  await expect(syncActorTestingForMessage(incoming)).resolves.toBeNull()
  await expect(syncActorTestingForMessage({ ...incoming, explicitTestRunId: 'run' })).resolves.toBeNull()
  for (const effect of [port.create, port.links, port.messages, port.attach, port.respond, port.rpc]) {
    expect(effect).not.toHaveBeenCalled()
  }
})

it.each([
  { environment: 'production' }, { environment_type: 'tgt_test' },
  { actor_role: 'energy_service_company' }, { message_family: 'PRODAT' },
  { business_code: 'S02' }, { rulebook_version: null },
])('validates UL1 snapshot scope only after selecting the latest run %j', async patch => {
  caseCode = 'UL1'
  candidates = [
    { ...currentRun(), id: 'later', created_at: '2026-12-19T12:01:00Z', ...patch },
    currentRun(),
  ]
  const message = { ...original, message_family: 'UTILTS', message_code: 'S03' }
  given([message])
  const incoming = { actorUserId: 'operator', edielMessage: message as unknown as EdielMessageRow }
  await expect(syncActorTestingForMessage(incoming)).rejects.toThrow('agt_run_scope_mismatch')
  await expect(syncActorTestingForMessage({ ...incoming, explicitTestRunId: 'run' })).resolves.toBeNull()
  for (const effect of [port.create, port.links, port.messages, port.attach, port.respond, port.rpc]) {
    expect(effect).not.toHaveBeenCalled()
  }
})

it.each([false, true])('keeps explicit S03 admin sync separate from a younger actor generation (stale=%s)', async stale => {
  caseCode = 'UL1'
  candidates = [
    { ...currentRun(), id: 'later', created_at: '2026-12-19T12:00:00.000001Z',
      approval_version: 'AGT 2026A · UL1', is_stale: stale },
    currentRun(),
  ]
  const message = { ...original, message_family: 'UTILTS', message_code: 'S03' }
  given([message])
  const incoming = { ...arrival, edielMessage: message as unknown as EdielMessageRow }
  if (stale) await expect(syncActorTestingForMessage(incoming)).resolves.toBeNull()
  await expect(syncActorTestingForMessage({ ...incoming, explicitTestRunId: 'run' }))
    .resolves.toMatchObject({ companyId: 'A', testKey: 'UL1', status: 'running' })
  expect(port.attach).toHaveBeenCalledOnce()
  expect(port.attach).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run', edielMessageId: 'source' }))
  expect(port.create).not.toHaveBeenCalled()
})

it('skriver att meddelandet är förberett tills det är skickat', async () => {
  caseCode = 'L1'
  const draft = { ...base, id: 'source', message_family: 'PRODAT', message_code: 'Z03', status: 'draft', related_message_id: null }
  given([draft])
  const waiting = await syncActorTestResultFromExistingMessages({ ...input, testKey: 'L1' })
  expect(waiting.portalStatus).toMatch(/^Förberedd, inte skickad/)
  given([{ ...draft, status: 'sent' }])
  expect((await syncActorTestResultFromExistingMessages({ ...input, testKey: 'L1' })).portalStatus).toMatch(/^Skickad\. Väntar/)
})

it('fortsätter med övriga fall när ett fall inte går att läsa', async () => {
  given([])
  const from = port.from.getMockImplementation()!
  let reads = 0
  port.from.mockImplementation((table: string) => {
    if (table === 'ediel_test_runs' && ++reads === 2) throw new Error('läsfel')
    return from(table)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const outcome = await syncAllActorTestsForCompany({ actorUserId: 'operator', companyId: 'A', autoRespond: false })
  expect(outcome).toHaveLength(ACTOR_TEST_CASES.length)
  expect(outcome.filter(item => item.status === 'sync_failed')).toHaveLength(1)
})

it('visar i alla tre underlagen att ett godkännande är inaktuellt och vilken version det gäller', async () => {
  given([])
  results = [
    { company_id: 'A', test_key: 'L1', status: 'passed', is_stale: true, stale_reason: 'Rutten ändrades', configuration_snapshot_id: 'version-1', configuration_hash: 'summa-1' },
    { company_id: 'A', test_key: 'L2', status: 'passed', is_stale: false, configuration_snapshot_id: 'version-2', configuration_hash: 'summa-2' },
  ]
  const evidence = await buildActorTestingEvidencePackage('A')
  expect(evidence.tests.find(test => test.testKey === 'L1')).toMatchObject({ isStale: true, staleReason: 'Rutten ändrades', configurationSnapshotId: 'version-1', configurationHash: 'summa-1' })
  expect(evidence.tests.find(test => test.testKey === 'L2')).toMatchObject({ isStale: false })
  const [, first, second] = renderActorTestingEvidenceCsv(evidence).split('\n')
  expect(first).toContain('"Ja","Rutten ändrades","version-1","summa-1"')
  expect(second).toContain('"Nej","","version-2","summa-2"')
  const pdf = Buffer.from(renderActorTestingEvidencePdf(evidence)).toString('utf8')
  expect(pdf).toContain('INAKTUELLA RESULTAT: L1)')
  expect(pdf).toContain('Version: version-1')
})
