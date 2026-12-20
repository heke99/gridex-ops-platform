import { beforeEach, expect, it, vi } from 'vitest'
import { syncActorTestResultFromExistingMessages } from '@/lib/ediel/actorTestingEngine'
const port = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  messages: vi.fn(),
  links: vi.fn(),
  attach: vi.fn(),
  event: vi.fn(),
}))
vi.mock('@/lib/tenant/scope', () => ({ isMissingRelationError: () => false }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc, from: port.from } }))
vi.mock('@/lib/ediel/testing/agtEngine', () => ({}))
vi.mock('@/lib/ediel/db', () => ({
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
  status: 'sent',
  direction: 'outbound',
  related_message_id: 'source',
}
const input = { actorUserId: 'operator', companyId: 'A', testKey: 'L2', autoRespond: false, autoSend: false }
const original = {
  ...base,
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
beforeEach(() => {
  caseCode = 'L2'
  vi.resetAllMocks()
  port.rpc.mockResolvedValue({ data: {}, error: null })
  port.from.mockImplementation((table) => {
    const data =
      table === 'ediel_test_runs'
        ? {
            id: 'run',
            company_id: 'A',
            test_case_code: caseCode,
            environment: 'test',
            started_at: '2026-12-19T12:00:00Z',
          }
        : null
    return {
      select() {
        return this
      },
      eq() {
        return this
      },
      gte() {
        return this
      },
      in() {
        return this
      },
      limit() {
        return this
      },
      order() {
        return this
      },
      maybeSingle() {
        return { data, error: null }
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
  direction: 'inbound',
  status: 'received',
  receiver_ediel_id: 'actor',
  sender_ediel_id: 'portal',
}
it.each([
  ['complete', {}, 'passed'],
  ['cancelled receipt', { status: 'cancelled' }, 'running'],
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
