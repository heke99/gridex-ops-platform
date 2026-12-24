import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ order: [] as string[], prepare: vi.fn(), create: vi.fn(), event: vi.fn(), outbox: vi.fn(), finalize: vi.fn() }))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: io.prepare }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.create }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event, linkEdielMessage: vi.fn(), listEdielTestRuns: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: io.outbox }))
vi.mock('@/lib/ediel/utilts/transactionPersistence', async original => ({ ...await original<Record<string, unknown>>(), finalizeUtiltsTransactionAck: io.finalize }))

import { createUtiltsRuntimeAcks } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type { EdielMessageRow } from '@/lib/ediel/types'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const source = (companyId: string | null = COMPANY) => ({ id: 'src-1', company_id: companyId, environment: 'test', direction: 'inbound',
  message_family: 'UTILTS', message_code: 'S02', raw_payload: "UNH+1+UTILTS:D:02B:UN:E5SE1B'BGM+E66+X+9'", status: 'validated' }) as unknown as EdielMessageRow
const plan = (over: Record<string, unknown> = {}) => ({ shouldSendContrl: false, contrlOutcome: null, shouldSendAperak: false, aperakOutcome: null,
  shouldSendUtiltsErr: false, utiltsErrCodes: [], utiltsErrDetails: [{ code: 'E10', referenceNumber: null, lineItemReference: null }],
  aperakApplicationErrors: [], reason: 'r', utiltsHeaderRejection: undefined, ...over }) as never
const disp = (disposition: string, responseType: string) => [{ transactionId: 'TX-1', disposition, responseType }] as never

beforeEach(() => {
  vi.clearAllMocks(); io.order.length = 0
  io.prepare.mockResolvedValue({ kind: 'fresh', draft: { d: 1 } })
  io.create.mockImplementation(async (p: { ackFamily: string }) => { io.order.push('create'); return { id: `ack-${p.ackFamily}`, status: 'draft', company_id: COMPANY } })
  io.outbox.mockImplementation(async () => { io.order.push('outbox'); return { id: 'ob-1' } })
  io.event.mockImplementation(async (e: { eventType: string }) => { io.order.push(`event:${e.eventType}`) })
  io.finalize.mockResolvedValue(undefined)
})

describe('createUtiltsRuntimeAcks enqueues fresh ACK drafts', () => {
  it('(a) E10 processability_rejected queues exactly one UTILTS_ERR before the created (not_sent) event', async () => {
    const ids = await createUtiltsRuntimeAcks({ actorUserId: 'actor', sourceMessage: source(), ackPlan: plan(), transactionDispositions: disp('processability_rejected', 'utilts_err') })
    expect(ids).toEqual(['ack-UTILTS_ERR'])
    expect(io.outbox).toHaveBeenCalledTimes(1)
    expect(io.outbox.mock.calls[0][0]).toMatchObject({ status: 'queued', queueOnlyIfInserted: true, sourceMessageId: 'src-1',
      message: { id: 'ack-UTILTS_ERR' }, payload: { ackFamily: 'UTILTS_ERR', outcome: 'negative', sourceMessageId: 'src-1' } })
    expect(io.order).toEqual(['create', 'outbox', 'event:created'])
  })
  it('(b) transaction APERAK is queued the same way', async () => {
    await createUtiltsRuntimeAcks({ actorUserId: 'actor', sourceMessage: source(), ackPlan: plan({ shouldSendAperak: true, aperakOutcome: 'positive' }), transactionDispositions: disp('accepted', 'positive_aperak') })
    expect(io.outbox).toHaveBeenCalledTimes(1)
    expect(io.outbox.mock.calls[0][0]).toMatchObject({ status: 'queued', queueOnlyIfInserted: true, payload: { ackFamily: 'APERAK', outcome: 'positive' } })
    expect(io.order).toEqual(['create', 'outbox', 'event:created'])
  })
  it('(c) enqueue failure logs blocked event, no created event, and propagates', async () => {
    io.outbox.mockRejectedValue(new Error('outbox down'))
    await expect(createUtiltsRuntimeAcks({ actorUserId: 'actor', sourceMessage: source(), ackPlan: plan(), transactionDispositions: disp('processability_rejected', 'utilts_err') })).rejects.toThrow('outbox down')
    const events = io.event.mock.calls.map(([e]) => e)
    expect(events.some(e => e.eventType === 'created' || e.eventType.endsWith('_sent'))).toBe(false)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ eventStatus: 'warning', payload: { ackFamily: 'UTILTS_ERR', ackMessageId: 'ack-UTILTS_ERR' } })
    expect(io.finalize).not.toHaveBeenCalled()
  })
  it('(d) existing protected original is returned without new outbox insert', async () => {
    io.prepare.mockResolvedValue({ kind: 'existing', message: { id: 'orig-1', status: 'sent' } })
    const ids = await createUtiltsRuntimeAcks({ actorUserId: 'actor', sourceMessage: source(), ackPlan: plan(), transactionDispositions: disp('processability_rejected', 'utilts_err') })
    expect(ids).toEqual(['orig-1'])
    expect(io.outbox).not.toHaveBeenCalled(); expect(io.create).not.toHaveBeenCalled(); expect(io.event).not.toHaveBeenCalled()
  })
  it('(e) tenant mismatch produces no outbox row', async () => {
    await expect(createUtiltsRuntimeAcks({ actorUserId: 'actor', sourceMessage: source(null), ackPlan: plan(), transactionDispositions: disp('processability_rejected', 'utilts_err') })).rejects.toThrow(/tenantkoppling/)
    io.prepare.mockRejectedValue(new Error('ack_source_tenant_mismatch'))
    await expect(createUtiltsRuntimeAcks({ actorUserId: 'actor', sourceMessage: source(), ackPlan: plan(), transactionDispositions: disp('processability_rejected', 'utilts_err') })).rejects.toThrow('ack_source_tenant_mismatch')
    expect(io.outbox).not.toHaveBeenCalled(); expect(io.create).not.toHaveBeenCalled()
  })
})

it.each([
  ['S01','production','23-DDK-S01-S','DDK',true],
  ['S01','test','23-DDK-S01-S','DDK',false],
  ['S01','production','23-DEA-S01-T','DEA',false],
  ['E31','test','23-DDQ-E31-S','DDK',true],
  ['E31','production','23-DDK-E31-S','DDQ',true],
  ['E31','production','23-DDQ-E31-S','DDQ',false],
  // The owner decided (R44.5.6, SV.06): E31-T to a supplier alone is received like other E31.
  ['E31','production','23-DDQ-E31-T','DDQ',false],
  ['E31','production','23-DDQ-E31-T','DDK',true],
] as const)('old positive draft %s %s %s %s',async (code,environment,app,role,held)=>{
  const raw_payload="UNA:+.? 'UNB+UNOC:3+1+2+261219:1430+X++"+app+"'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+"+code+":SVK:260+DOC+9+AB'NAD+"+role+"'IDE+24+TX-1'NAD+DDK+77777'UNT+5+1'UNZ+1+X'"
  const message={...source(),message_code:code,environment,raw_payload,application_reference:app}
  io.prepare.mockResolvedValue({ kind:'existing',queueRepair:true,message:{id:'old',status:'draft',company_id:COMPANY} })
  const operation=createUtiltsRuntimeAcks({actorUserId:'actor',sourceMessage:message,ackPlan:plan({shouldSendAperak:true,aperakOutcome:'positive'}),transactionDispositions:disp('accepted','positive_aperak')})
  if (held) {
    await expect(operation).rejects.toThrow('utilts_settlement_recipient_review')
    expect(io.prepare).not.toHaveBeenCalled()
  } else await expect(operation).resolves.toEqual(['old'])
  expect(io.create).not.toHaveBeenCalled()
  expect(io.outbox).toHaveBeenCalledTimes(held?0:1)
  expect(io.finalize).toHaveBeenCalledTimes(held?0:1)
})
