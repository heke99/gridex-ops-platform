// r4456: KQ7, NY.44
// Ett leveransslut (Z05) för en anläggning utan bekräftad leverans hos oss hålls utan svar. Handläggaren
// ska få ett larm med det som inte stämmer och sista svarstid. Påhittade uppgifter, inget sänds.
import { beforeEach, expect, it, vi } from 'vitest'
import type { SupplyObjectPartition } from '@/lib/ediel/flows/supplyMarketTransition'
import type { ProdatApplicationObjectValidation } from '@/lib/ediel/prodat/prodatApplicationObjectValidation'
import { recordHeldSupplyReplies } from '@/lib/ediel/flows/heldSupplyReplyReview'
import { heldReplyFacts, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'

const id = (n: number) => `d2340000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), MESSAGE = id(3), ACTOR = id(4), POINT = '735999111122223333', UNKNOWN = '735999111122224444'
const io = vi.hoisted(() => ({ facts: null as unknown, records: [] as { company: string, review: Record<string, unknown> }[], events: [] as Record<string, unknown>[], fail: [] as string[] }))
vi.mock('@/lib/ediel/reviews/ruleReviewStore', () => ({
  reviewRpc: async (name: string, args: Record<string, unknown>) => {
    if (io.fail.includes('facts')) return { data: null, error: { message: 'private database details' } }
    expect(name).toBe('gridex_ediel_held_supply_deviations_v1')
    expect(args).toMatchObject({ p_company_id: COMPANY, p_message_id: MESSAGE })
    return { data: io.facts, error: null }
  },
  recordRuleReview: async (company: string, _actor: string, review: Record<string, unknown>) => {
    if (io.fail.includes(String(review.subjectKey))) throw Error('private database details')
    io.records.push({ company, review })
  },
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: async (event: Record<string, unknown>) => {
  if (io.fail.includes('event')) throw Error('private event details')
  io.events.push(event)
} }))

const message = (own: object = {}) => ({ id: MESSAGE, company_id: COMPANY, environment: 'test' as const, message_code: 'Z05' as const, message_received_at: '2027-01-21T09:00:00Z', ...own })
const object = (objectId: string, segmentIndex: number) => ({ messageIndex: 0 as const, messageReference: 'M', objectId, identityAgency: '9',
  registers: [{ lineIndex: 0, lineNumber: '1', registerIndex: null, registerPosition: 1, segmentIndex }] })
const held = (objectId: string, segmentIndex: number, reason = 'z05_accepted_relationship_baseline_required'): SupplyObjectPartition => ({ object: object(objectId, segmentIndex), disposition: 'held', reason })
const record = (partition: SupplyObjectPartition[] | null, own: object = {}, rejectionWaits = false) =>
  recordHeldSupplyReplies({ actorUserId: ACTOR, message: message(own), partition, rejectionWaits } as Parameters<typeof recordHeldSupplyReplies>[0])

beforeEach(() => { io.facts = { deviations: ['meteringPoint'], meteringPointId: null }; io.records = []; io.events = []; io.fail = [] })

it.each<[string, string, string[], string]>([
  ['en okänd mätpunkt', 'z05_accepted_relationship_baseline_required', ['meteringPoint'], 'Z05: anläggningen finns inte hos oss.'],
  ['fel kund på en känd leverans', 'z05_original_object_mismatch', ['customer'], 'Z05: kunden saknas eller är en annan än hos oss.'],
])('%s larmar med sista svarstid och vad som är fel', async (_name, reason, deviations, text) => {
  io.facts = { deviations, meteringPointId: id(10) }
  expect(await record([held(UNKNOWN, 6, reason)], {}, true)).toBe(1)
  expect(io.records).toEqual([{ company: COMPANY, review: expect.objectContaining({ ruleId: 'KQ7', subjectType: 'held_reply', subjectKey: `${MESSAGE}:6`, environment: 'test', status: 'action_required',
    meteringPointId: id(10), dueAt: '2027-01-21T09:30:00.000Z', outcome: { result: 'held_reply_unanswered' }, inputRefs: expect.objectContaining({ deviations, heldReason: reason, rejectionWaits: true }) }) }])
  expect(RULE_REVIEW_RESULTS.held_reply_unanswered).toContain('inte besvarat')
  expect(heldReplyFacts({ ...io.records[0].review.inputRefs as object, rejectionWaits: false })).toBe(text)
  expect(io.events).toEqual([])
})
it('varje anläggning får sitt larm, och samma meddelande igen har samma nyckel och innehåll', async () => {
  const partition: SupplyObjectPartition[] = [{ object: object(POINT, 6), disposition: 'applied', effectReceiptId: id(20), effectFactsHash: 'a'.repeat(64) }, held(UNKNOWN, 14), held('735999111122225555', 22)]
  await record(partition)
  const first = structuredClone(io.records)
  expect(first.map(entry => entry.review.subjectKey)).toEqual([`${MESSAGE}:14`, `${MESSAGE}:22`])
  io.records = []
  await record(partition)
  expect(io.records).toEqual(first)
})
it('verkställda, avvisade och andra besked larmar inte här', async () => {
  expect(await record([held(UNKNOWN, 6, 'own_application_not_accepted')])).toBe(0)
  expect(await record([held(UNKNOWN, 6)], { message_code: 'Z04' })).toBe(0)
  expect(await record(null)).toBe(0)
  expect(io.records).toEqual([])
})
it('utan mottagningstid sätts ingen påhittad frist', async () => {
  await record([held(UNKNOWN, 6)], { message_received_at: null })
  expect(io.records[0].review.dueAt).toBeNull()
})

it('efter återställning larmas bara godkända egna objekt i den granskade källan', async () => {
  const rolledBackApplication: ProdatApplicationObjectValidation = {
    version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only', headerDecision: 'accepted',
    objects: [
      { ...object(POINT, 6), applicationDecision: 'rejected', reasonCodes: [] },
      { ...object(UNKNOWN, 15), applicationDecision: 'accepted', reasonCodes: [] },
    ],
  }
  const input = { actorUserId: ACTOR, message: message(), partition: null, rolledBackApplication, rejectionWaits: true }
  expect(await recordHeldSupplyReplies(input)).toBe(1)
  expect(io.records).toEqual([{ company: COMPANY, review: expect.objectContaining({ subjectKey: `${MESSAGE}:15`,
    dueAt: '2027-01-21T09:30:00.000Z', inputRefs: expect.objectContaining({ heldReason: 'supply_source_apply_rolled_back', rejectionWaits: true }) }) }])
  expect(await recordHeldSupplyReplies({ ...input, rolledBackApplication: { ...input.rolledBackApplication, headerDecision: 'held' } })).toBe(0)
  expect(await recordHeldSupplyReplies({ ...input, message: message({ message_code: 'Z04' }) })).toBe(0)
  expect(await recordHeldSupplyReplies({ ...input, partition: [{ disposition: 'applied', object: object(UNKNOWN, 15),
    effectReceiptId: id(22), effectFactsHash: 'a'.repeat(64) }] })).toBe(0)
  expect(io.records).toHaveLength(1)
})
it('ett larm som inte kan sparas syns på meddelandet och stoppar inte nästa anläggning', async () => {
  io.fail = [`${MESSAGE}:6`]
  expect(await record([held(UNKNOWN, 6), held(POINT, 14)])).toBe(1)
  expect(io.records.map(entry => entry.review.subjectKey)).toEqual([`${MESSAGE}:14`])
  expect(io.events).toEqual([expect.objectContaining({ edielMessageId: MESSAGE, eventStatus: 'error', payload: { part: 'reply_alarm', segmentIndex: 6 } })])
  expect(JSON.stringify(io.events)).not.toContain('private')
})
it('kan orsaken inte läsas sparas larmet ändå, och felet syns', async () => {
  io.fail = ['facts']
  expect(await record([held(UNKNOWN, 6)])).toBe(1)
  expect(io.records[0].review).toMatchObject({ dueAt: '2027-01-21T09:30:00.000Z', inputRefs: { deviations: [] } })
  expect(io.events).toEqual([expect.objectContaining({ payload: { part: 'reply_alarm_facts', segmentIndex: 6 } })])
})
it('kan inte heller felet sparas går mottagningen ändå vidare', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.fail = [`${MESSAGE}:6`, 'event']
  try {
    expect(await record([held(UNKNOWN, 6)])).toBe(0)
    expect(log).toHaveBeenCalledWith('ediel_held_supply_reply_failure_not_recorded', { part: 'reply_alarm', edielMessageId: MESSAGE })
  } finally { log.mockRestore() }
})

it('larmar även om ett återtaget leveransslut som måste granskas', async () => {
  expect(await record([held(UNKNOWN, 6, 'z05c_exact_original_ending_unavailable')])).toBe(1)
  expect(io.records[0].review).toMatchObject({ ruleId: 'KQ7', dueAt: '2027-01-21T09:30:00.000Z', inputRefs: { messageCode: 'Z05' } })
})
