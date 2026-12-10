// masterplan: ENV-08, AT-ENV-08
// ediel-defect: E-DTM137-SOMMARTID
import {afterEach,describe,expect,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:vi.fn()}}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',()=>({resolveCanonicalRulePack:vi.fn()}))
import {buildAperakDraft} from '@/lib/ediel/ack'
import {renderAperakEdiel} from '@/lib/ediel/aperakEngine'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {raw,line} from './fixtures/prodat-register'
import {head,source} from './fixtures/prodat-identity'
import type {EdielMessageRow} from '@/lib/ediel/types'

// P p43 (ENV-08): the PRODAT profile, including its APERAK, states every
// payload time in Swedish standard time UTC+1 all year. DTM+137 (creation)
// and DTM+178 (A901, arrival) of one APERAK must share that fixed clock; a
// summer-time creation stamp lies one hour ahead of its own arrival stamp.
afterEach(()=>vi.useRealTimers())

const original=raw([...head(),line('1','735123456789012345',undefined,'9'),['RFF',['LI','OWN-A']]],'Z06')
const sourceMessage=(receivedAt:string)=>({...source(original,'Z06'),company_id:'company',message_received_at:receivedAt}) as unknown as EdielMessageRow
const dates=(payload:string)=>{const wire=tokenizeEdifact(payload);return wire.segments.filter(s=>s.tag==='DTM').map(s=>segmentComposite(s,1,wire.una))}

describe('PRODAT APERAK DTM+137 uses fixed UTC+1 like DTM+178',()=>{
 it.each([
  ['2026-07-01T10:15:59Z','202607011115'], // CEST: Stockholm wall clock would say 12:15
  ['2026-12-01T10:15:00Z','202612011115'],
  ['2026-10-25T00:30:00Z','202610250130'], // the repeated DST hour
  ['2027-03-28T01:30:00Z','202703280230'], // the skipped DST hour
 ])('renders creation instant %s as %s',(instant,expected)=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(instant))
  const draft=buildAperakDraft({sourceMessage:sourceMessage(instant),outcome:'positive'})
  const dtm=dates(String(draft.rawPayload))
  expect(dtm).toContainEqual(['137',expected,'203'])
  // Arrival and creation are the same instant here and must be the same wire minute.
  expect(dtm).toContainEqual(['178',expected,'203'])
 })

 it('never stamps the APERAK as created after a later instant on the same fixed clock',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-07-01T10:00:00Z'))
  const rendered=renderAperakEdiel({source:{id:'SRC',messageFamily:'PRODAT',messageCode:'Z06',rawPayload:original,messageReceivedAt:'2026-07-01T10:00:00Z'},
   refs:{documentReference:'DOC'},externalReference:'AP',transactionReference:'DM',outcome:'positive'})
  const created=rendered.segments.find(s=>s.startsWith('DTM+137:'))!
  const received=rendered.segments.find(s=>s.startsWith('DTM+178:'))!
  expect(created.split(':')[1]).toBe(received.split(':')[1])
 })
})
