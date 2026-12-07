// OPS-1811B-22: a retained ACK original gets its missing outbox entry repaired as prepared only;
// existing transport state is never requeued or changed and no second ACK is built.
import {beforeEach, expect, it, vi} from 'vitest'
import {createHash} from 'node:crypto'
import {source} from './fixtures/prodat-identity'
const io=vi.hoisted(()=>({message:null as import('@/lib/ediel/types').EdielMessageRow|null,
  endpoint:vi.fn(),actor:vi.fn(),record:vi.fn(),capture:vi.fn(),ack:vi.fn(),event:vi.fn(),tenant:vi.fn(),prepare:vi.fn(),outbox:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{}}))
vi.mock('@/lib/ediel/db',()=>({getEdielMessageById:async()=>io.message,createEdielMessageEvent:io.event}))
vi.mock('@/lib/ediel/ack/technicalSyntaxAuthority',()=>({readEdielTechnicalSourceEndpoint:io.endpoint,
  recordEdielTechnicalSyntaxDecision:io.record,captureEdielTechnicalSyntaxAckEvidence:io.capture,technicalSyntaxAckQualification:()=>null}))
vi.mock('@/lib/ediel/services/authorization',()=>({assertEdielTenantActor:io.actor}))
vi.mock('@/lib/ediel/core/tenantResolver',()=>({resolveInboundTenantForMessage:io.tenant}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:io.ack}))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft',()=>({prepareSourceAckDraft:io.prepare}))
vi.mock('@/lib/ediel/outbox/createOutboxItem',()=>({createOutboxItem:io.outbox}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller',()=>({runInboundEdielMailEngine:vi.fn()}))
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
const wire="UNB+UNOC:3+12345:ZZ+54321:ZZ+260930:1200+I'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+D+9'UNT+99+M'UNZ+1+I'"
beforeEach(()=>{
  vi.clearAllMocks();io.message={...source(wire),message_family:'OTHER'}
  io.endpoint.mockResolvedValue({companyId:'technical-tenant',environment:'test',sourceHash:createHash('sha256').update(wire,'utf8').digest('hex')})
  io.actor.mockResolvedValue(undefined);io.record.mockResolvedValue(undefined);io.capture.mockResolvedValue(undefined)
  io.ack.mockResolvedValue({id:'ack',status:'draft'});io.event.mockResolvedValue(undefined);io.outbox.mockResolvedValue({id:'outbox'})
})
const run=()=>processInboundEdielMessage({actorUserId:'00000000-0000-4000-8000-000000000002',edielMessageId:io.message!.id})
it.each(['prepared','failed','sent'])('repairs a missing outbox entry for a retained %s CONTRL original as prepared only',async status=>{
  const original={id:'retained-contrl',company_id:'technical-tenant',environment:'test',message_family:'CONTRL',status,raw_payload:'immutable'}
  io.prepare.mockResolvedValue({kind:'existing',message:original})
  await run()
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.outbox).toHaveBeenCalledTimes(1)
  const [call]=io.outbox.mock.calls[0]
  expect(call).toMatchObject({message:original,sourceMessageId:io.message!.id,status:'prepared'})
  expect(call.queueOnlyIfInserted).toBeUndefined()
  expect(original.status).toBe(status);expect(original.raw_payload).toBe('immutable')
})
it('still queues only a freshly created ACK, once',async()=>{
  io.prepare.mockResolvedValue({kind:'draft',draft:{messageFamily:'CONTRL'}})
  await run()
  expect(io.ack).toHaveBeenCalledTimes(1)
  expect(io.outbox).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({status:'queued',queueOnlyIfInserted:true}))
})
