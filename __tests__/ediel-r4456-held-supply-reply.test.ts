// r4456: KQ7, NY.44
// Ett leveransslut (Z05) för en anläggning utan bekräftad leverans hos oss hålls utan svar. Handläggaren
// ska få ett larm med det som inte stämmer och sista svarstid. Påhittade uppgifter, inget sänds.
import { beforeEach, expect, it, vi } from 'vitest'
import type { SupplyObjectPartition } from '@/lib/ediel/flows/supplyMarketTransition'
import { recordHeldSupplyReplies } from '@/lib/ediel/flows/heldSupplyReplyReview'
import { heldReplyFacts, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'

const id = (n: number) => `d2340000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), MESSAGE = id(3), ACTOR = id(4), POINT = '735999111122223333', UNKNOWN = '735999111122224444'
const io = vi.hoisted(() => ({ points: [] as { id: string, company: string, number: string }[], records: [] as { company: string, review: Record<string, unknown> }[], fail: false }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string, table: string) => ({ eq: (column: string, value: string) => ({ limit: async () => {
    if (table !== 'metering_points' || column !== 'ediel_metering_point_id') throw Error('unexpected read')
    return { data: io.points.filter(point => point.company === company && point.number === value).map(({ id }) => ({ id })), error: null }
  } }) }),
}))
vi.mock('@/lib/ediel/reviews/ruleReviewStore', () => ({ recordRuleReview: async (company: string, _actor: string, review: Record<string, unknown>) => {
  if (io.fail) throw Error('ediel_rule_review_invalid')
  io.records.push({ company, review })
} }))

const message = (own: object = {}) => ({ id: MESSAGE, company_id: COMPANY, environment: 'test' as const, message_code: 'Z05' as const, message_received_at: '2027-01-21T09:00:00Z', ...own })
const object = (objectId: string, segmentIndex: number) => ({ messageIndex: 0 as const, messageReference: 'M', objectId, identityAgency: '9',
  registers: [{ lineIndex: 0, lineNumber: '1', registerIndex: null, registerPosition: 1, segmentIndex }] })
const held = (objectId: string, segmentIndex: number, reason = 'z05_accepted_relationship_baseline_required'): SupplyObjectPartition => ({ object: object(objectId, segmentIndex), disposition: 'held', reason })
const record = (partition: SupplyObjectPartition[] | null, own: object = {}, rejectionWaits = false) =>
  recordHeldSupplyReplies({ actorUserId: ACTOR, message: message(own), partition, rejectionWaits } as Parameters<typeof recordHeldSupplyReplies>[0])

beforeEach(() => { io.points = [{ id: id(10), company: COMPANY, number: POINT }]; io.records = []; io.fail = false })

it('en okänd mätpunkt larmar med sista svarstid och vad som är fel', async () => {
  expect(await record([held(UNKNOWN, 6)])).toBe(1)
  expect(io.records).toEqual([{ company: COMPANY, review: expect.objectContaining({ ruleId: 'KQ7', subjectType: 'held_reply', subjectKey: `${MESSAGE}:6`, environment: 'test', status: 'action_required',
    meteringPointId: null, dueAt: '2027-01-21T09:30:00.000Z', outcome: { result: 'held_reply_unanswered' }, inputRefs: expect.objectContaining({ deviations: ['meteringPoint'], rejectionWaits: false }) }) }])
  expect(RULE_REVIEW_RESULTS.held_reply_unanswered).toContain('inte besvarat')
  expect(heldReplyFacts(io.records[0].review.inputRefs as Record<string, unknown>)).toBe('Z05: anläggningen finns inte hos oss.')
})
it('en känd mätpunkt utan bekräftad leverans larmar med det felet', async () => {
  await record([held(POINT, 6)], {}, true)
  expect(io.records[0].review).toMatchObject({ meteringPointId: id(10), inputRefs: { deviations: ['supply'], rejectionWaits: true } })
})
it('ett annat bolags mätpunkt är okänd', async () => {
  io.points = [{ id: id(11), company: OTHER, number: POINT }]
  await record([held(POINT, 6)])
  expect(io.records).toEqual([{ company: COMPANY, review: expect.objectContaining({ meteringPointId: null, inputRefs: expect.objectContaining({ deviations: ['meteringPoint'] }) }) }])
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
it('utan mottagningstid sätts ingen påhittad frist, och ett sparfel når anroparen', async () => {
  await record([held(UNKNOWN, 6)], { message_received_at: null })
  expect(io.records[0].review.dueAt).toBeNull()
  io.fail = true
  await expect(record([held(UNKNOWN, 6)])).rejects.toThrow('ediel_rule_review_invalid')
})
