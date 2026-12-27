// r4456: 25.17b
import { createHash, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftE66Contrls } from '@/lib/inbound-mail/draftE66Contrls'
import { qualifyNextDurableE66 } from '@/lib/inbound-mail/qualifyDurableE66'
import { withE66FailureRecord } from '@/lib/inbound-mail/recordE66Failure'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

const io = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), endpoint: vi.fn(), record: vi.fn(), capture: vi.fn(), require: vi.fn(),
  authorize: vi.fn(), retained: vi.fn(), prepare: vi.fn(), replay: vi.fn(), correlate: vi.fn(),
  route: vi.fn(), validate: vi.fn(), note: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', () => ({
  mapWithConcurrency: (rows: unknown[], _: number, visit: (row: unknown) => Promise<unknown>) => Promise.all(rows.map(visit)),
}))
vi.mock('@/lib/ediel/ack/technicalSyntaxAuthority', () => ({
  readEdielTechnicalSourceEndpoint: io.endpoint, recordEdielTechnicalSyntaxDecision: io.record,
  captureEdielTechnicalSyntaxAckEvidence: io.capture, requireEdielTechnicalSyntaxAckEvidence: io.require,
  technicalSyntaxAckQualification: ({ evidence }: { evidence: unknown }) => evidence,
}))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.authorize }))
vi.mock('@/lib/ediel/core/ackDraftSource', () => ({ readExistingAckBeforeDraft: io.retained }))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: io.prepare }))
vi.mock('@/lib/ediel/ack/sourceCorrelation', () => ({ readPhysicalAckSourceCorrelation: io.correlate }))
vi.mock('@/lib/ediel/core/ackPolicy', () => ({ readProtectedOutboundAckReplay: io.replay }))
vi.mock('@/lib/ediel/ack/technicalSyntaxRoute', () => ({ readTechnicalSyntaxAckRoute: io.route }))
vi.mock('@/lib/ediel/rulebook/validator', () => ({ validateRulebookMessageWithRegistry: io.validate }))
vi.mock('@/lib/ediel/flows/utiltsNotSaved', () => ({ noteUtiltsNotSaved: io.note }))

const sourceId = randomUUID(), companyId = randomUUID(), mailboxId = randomUUID()
const scope = { companyId, mailboxId, environment: 'test' as const, actorUserId: randomUUID() }
const message = {
  ...energyHandoffMessage('2026-10-01', companyId), id: sourceId, inbound_email_message_id: randomUUID(),
  sender_ediel_id: '91100', interchange_reference: '260831181101',
}
const sourceHash = createHash('sha256').update(message.raw_payload!).digest('hex')
const copies = Array.from({ length: 11 }, (_, i) => ({
  id: i ? randomUUID() : message.inbound_email_message_id, company_id: companyId, internet_message_id: '<copies@example.invalid>',
  raw_edifact_payload: message.raw_payload, received_at: message.message_received_at, received_at_source: 'imap_internal_date',
}))
const deadline = 265_000
const run = () => draftE66Contrls({ ...scope, mailboxIds: [mailboxId] }, deadline)
const qualify = () => withE66FailureRecord(scope, claim => qualifyNextDurableE66(scope, claim, true, () => Date.now() < deadline))
const timers = new Set<string>(), events = new Map<string, Record<string, unknown>>()
const operations: string[] = []
let pause: string, fault: string, reused: boolean, decision: string, saved: Record<string, unknown> | null

function step(name: string) {
  operations.push(name)
  if (name === pause) vi.setSystemTime(deadline)
}
function resume() {
  vi.setSystemTime(0)
  pause = ''
}
function query(table: string) {
  let fields = '', row: Record<string, unknown> = {}
  const filters: Record<string, string> = {}
  return {
    select(value: string) { fields = value; return this },
    eq(key: string, value: string) { filters[key] = value; return this },
    is() { return this }, order() { return this }, in() { return this },
    async limit(n: number) { step('sample'); return { data: copies.slice(0, n) } },
    async maybeSingle() {
      if (table === 'inbound_email_messages') { step('own'); return { data: copies[0] } }
      if (table === 'ediel_message_events') {
        step('old event')
        expect(filters).toEqual({
          id: expect.any(String), company_id: companyId, ediel_message_id: sourceId, event_type: 'manual_note', event_status: 'info',
        })
        if (fault === 'old event') return { error: Error('event_read_failed') }
        const event = events.get(filters.id)
        return { data: event && Object.entries(filters).every(([key, value]) => event[key] === value) ? event : null }
      }
      expect(table).toBe('ediel_messages')
      step(operations.at(-1) === 'timers' ? 'event scope' : 'source')
      return { data: message }
    },
    async range(start: number, end: number) {
      if (table === 'ediel_messages') {
        step('originals')
        return { data: filters.company_id === companyId ? [{ id: sourceId, inbound_email_message_id: copies[0].id }] : [] }
      }
      expect(table).toBe('inbound_email_messages')
      if (fields.includes('internet_message_id')) {
        expect(end - start + 1).toBe(10)
        step('copies ' + start)
        if (fault === 'page') return { error: Error('page_failed') }
        return { data: copies.slice(start, end + 1) }
      }
      step('receipts')
      const earlier = { ...copies[0], id: randomUUID(), received_at: '2026-09-30T12:00:00Z' }
      return { data: reused ? [earlier, ...copies] : copies }
    },
    async upsert(rows: { timer_type: string }[], options: unknown) {
      expect(table).toBe('ediel_sla_timers')
      expect(options).toEqual({ onConflict: 'ediel_message_id,timer_type', ignoreDuplicates: true })
      step('timers')
      if (fault === 'timers') return { error: Error('timers_failed') }
      rows.forEach(item => timers.add(item.timer_type))
      return { error: null }
    },
    insert(record: Record<string, unknown>) { row = record; return this },
    async single() {
      expect(table).toBe('ediel_message_events')
      expect(row).toEqual(expect.objectContaining({ company_id: companyId, ediel_message_id: sourceId, id: expect.any(String) }))
      step('event')
      if (fault === 'event') return { error: Error('event_insert_failed') }
      const id = String(row.id)
      if (events.has(id)) return { error: { code: '23505' } }
      events.set(id, row)
      return { data: row }
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: deadline - 1_000, toFake: ['Date'] })
  vi.resetAllMocks()
  operations.length = 0
  timers.clear()
  events.clear()
  saved = null
  pause = fault = decision = ''
  reused = false
  io.from.mockImplementation(query)
  io.rpc.mockImplementation(async (name, args) => {
    switch (name) {
      case 'gridex_e66_without_contrl_v1': return { data: saved ? [] : [{ sourceId, companyId }] }
      case 'gridex_claim_e66_qualification_v1':
        return { data: { kind: 'claimed', phase: 'qualification', leaseToken: randomUUID(), sourceId } }
      case 'gridex_finish_e66_technical_rejection_v1': step('finish'); return { data: saved?.id }
      case 'gridex_record_e66_failure_v1': step('failure'); return { data: true }
      case 'ediel_require_source_bytes_available_v1': step('bytes'); return {}
      case 'ediel_create_outbound_ack_atomic_v1':
        step('save')
        if (fault === 'lock') return { error: { code: '55P03', message: 'lock_timeout' } }
        expect(saved).toBeNull()
        saved = {
          id: randomUUID(), company_id: companyId, environment: 'test', direction: 'outbound', message_standard: 'edifact',
          message_family: 'CONTRL', related_message_id: sourceId, ack_outcome: args.p_outcome, raw_payload: args.p_draft.rawPayload,
        }
        return { data: { version: 1, sourceMessage: message, ackMessage: saved } }
      default: throw Error('unexpected rpc ' + name)
    }
  })
  io.retained.mockImplementation(async ({ outcome }) => {
    step('retained')
    if (saved && outcome && outcome !== saved.ack_outcome) throw Error('blocked_final_ack_exists')
    return saved
  })
  io.endpoint.mockImplementation(async () => { step('endpoint'); return { ...scope, sourceHash } })
  io.authorize.mockImplementation(async () => step('actor'))
  io.record.mockImplementation(async args => { step('record'); decision = args.syntaxDecision })
  io.capture.mockImplementation(async () => { step('capture'); return { sourceHash, syntaxDecision: decision } })
  io.prepare.mockImplementation(async () => {
    step('prepare')
    return saved ? { kind: 'existing', message: saved } : { kind: 'draft', draft: { rawPayload: 'synthetic' } }
  })
  io.correlate.mockImplementation(() => ({
    scope: 'interchange', acknowledgedReferences: [], classification: { outcome: decision === 'accepted' ? 'positive' : 'negative' },
  }))
  io.replay.mockImplementation(async () => { step('replay'); return null })
  io.require.mockImplementation(async () => { step('evidence'); return { sourceHash, environment: 'test' } })
  io.route.mockImplementation(async () => { step('route'); return { route: {}, routeRuntime: {} } })
  io.validate.mockImplementation(async () => {
    step('validate')
    return { fieldRuleSource: 'technical_source', blocking: fault === 'validation', technicalSyntaxAckEvidence: {} }
  })
})
afterEach(() => { vi.useRealTimers() })

it.each(['source', 'retained', 'sample', 'own', 'copies 0', 'copies 10', 'receipts', 'endpoint', 'actor', 'record',
  'capture', 'timers', 'event scope', 'event', 'prepare', 'replay', 'bytes', 'evidence', 'route', 'validate'])(
  'avbryter efter %s och fullföljer med en händelse och en positiv CONTRL nästa gång', async stop => {
    pause = stop
    expect(await run()).toEqual([])
    expect(operations.at(-1)).toBe(stop)
    expect(saved).toBeNull()
    resume()
    expect(await run()).toEqual([])
    expect(operations).toContain('copies 10')
    expect(saved).toMatchObject({ ack_outcome: 'positive' })
    expect(timers.has('contrl_due')).toBe(true)
    expect(events.size).toBe(1)
    expect(await run()).toEqual([])
    expect(operations.filter(name => name === 'save')).toHaveLength(1)
  },
)
it.each([
  ['page', 'copies 0', 'e66_peak_review_interchange_unproven'], ['timers', 'timers', 'timers_failed'],
  ['event', 'event', 'event_insert_failed'],
  ['validation', 'validate', 'canonical_technical_ack_validation_required'], ['lock', 'save', 'lock_timeout'],
])('behåller det verkliga felet %s även om tiden tog slut samtidigt', async (failure, stop, reason) => {
  pause = stop
  fault = failure
  expect(await run()).toEqual(['e66-contrl ' + sourceId + ': ' + reason])
  expect(operations.filter(name => name === stop)).toHaveLength(1)
  expect(saved).toBeNull()
})

it('två avbrott vid samma klockhändelse väntar med kvittensen tills händelsen kunnat verifieras', async () => {
  for (let turn = 0; turn < 2; turn++) {
    vi.setSystemTime(deadline - 1_000)
    pause = 'event'
    expect(await qualify()).toEqual({ state: 'progress', sourceId })
    expect(operations.at(-1)).toBe('event')
    expect(events.size).toBe(1)
    expect(io.prepare).not.toHaveBeenCalled()
    expect(io.note).not.toHaveBeenCalled()
    expect(saved).toBeNull()
  }
  expect(operations.filter(name => name === 'event')).toHaveLength(2)
  expect(operations).not.toContain('old event')
  resume()
  expect(await qualify()).toEqual({ state: 'stopped', sourceId })
  expect(operations.filter(name => name === 'old event' || name === 'prepare' || name === 'save'))
    .toEqual(['old event', 'prepare', 'save'])
  expect(operations).not.toContain('failure')
  expect(saved).toMatchObject({ ack_outcome: 'positive' })
  expect(events.size).toBe(1)
})
it.each(['wrong scope', 'old event'])('registrerar kvarstående fel när händelsen kontrolleras igen (%s)', async failure => {
  pause = 'event'
  expect(await qualify()).toEqual({ state: 'progress', sourceId })
  resume()
  fault = failure
  pause = 'old event'
  if (failure === 'wrong scope') {
    for (const event of events.values()) event.company_id = randomUUID()
    await expect(qualify()).rejects.toMatchObject({ code: '23505' })
  } else {
    await expect(qualify()).rejects.toThrow('event_read_failed')
  }
  expect(operations.slice(-2)).toEqual(['old event', 'failure'])
  expect(io.note).toHaveBeenCalledOnce()
  expect(saved).toBeNull()
})

it('avbruten första sida ger varken felräkning eller negativ kvittens vid kvalificering', async () => {
  pause = 'copies 0'
  expect(await qualify()).toEqual({ state: 'progress', sourceId })
  expect(operations.at(-1)).toBe(pause)
  expect(io.note).not.toHaveBeenCalled()
  expect(io.record).not.toHaveBeenCalled()
  resume()
  expect(await qualify()).toEqual({ state: 'stopped', sourceId })
  expect(saved).toMatchObject({ ack_outcome: 'positive' })
})
it('verkligt sidfel vid kvalificering registreras även vid tidsgränsen', async () => {
  pause = 'copies 0'
  fault = 'page'
  await expect(qualify()).rejects.toThrow('e66_peak_review_interchange_unproven')
  expect(operations.at(-1)).toBe('failure')
  expect(io.note).toHaveBeenCalledOnce()
})
it('ändrar aldrig en negativ kvittens om återanvändning inte längre kan styrkas', async () => {
  pause = 'save'
  reused = true
  expect(await qualify()).toEqual({ state: 'progress', sourceId })
  resume()
  reused = false
  await expect(qualify()).rejects.toThrow('blocked_final_ack_exists')
  expect(operations.filter(name => name === 'save')).toHaveLength(1)
  expect(saved).toMatchObject({ ack_outcome: 'negative' })
})
it.each(['receipts', 'record', 'capture', 'prepare', 'route', 'save'])(
  'återanvänd referens får bara en negativ CONTRL vid omstart efter %s', async stop => {
    reused = true
    pause = stop
    expect(await qualify()).toEqual({ state: 'progress', sourceId })
    expect(operations.at(-1)).toBe(stop)
    resume()
    expect(await qualify()).toEqual({ state: 'technical_rejected', sourceId })
    expect(saved).toMatchObject({ ack_outcome: 'negative' })
    expect(operations.filter(name => name === 'save')).toHaveLength(1)
    expect(operations.at(-1)).toBe('finish')
    expect(io.note).not.toHaveBeenCalled()
  },
)
