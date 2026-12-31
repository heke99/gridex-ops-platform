import {it,expect,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
import {makeSwitch,checkReply,monthWire,calendar,month} from '../scripts/lib/staging-customer-to-draft.mjs'
import {assertRawTestEdifactPreflight} from '@/lib/ediel/testing/testCenterRawEdifactImport'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:Object.freeze({})}))
vi.mock('node:crypto',async original=>{
 const mod=await original<typeof import('node:crypto')>()
 let n=0
 return {...mod,randomUUID:()=>String(++n).padStart(8,'0')+'-1234-4222-8000-000000000001'}
})
it('same synthetic messages with fixed test time and generated identifiers',()=>{
 vi.useFakeTimers({toFake:['Date']})
 vi.setSystemTime(new Date('2026-09-17T10:00:00Z'))
 try {
 const x=makeSwitch('12345678-1000-4000-8000-012345678901','0123456789abcdef0123456789abcdef','POA1234')
 checkReply(x)
 calendar(x)
 vi.setSystemTime(new Date('2026-12-02T10:00:00Z'))
 const e66=monthWire(x)
 expect(assertRawTestEdifactPreflight(e66,month).receiverEdielId).toBe(x.sender)
 const all={Z03:x.z03,Z04:x.z04,CONTRL:x.contrl,APERAK:x.aperak,E66:e66}
 for(const [code,wire] of Object.entries(all)){
   const env=EdifactEnvelopeCodec.decode(wire)
   expect(env.environment).toBe('test')
   expect(env.messageCount).toBe(1)
   writeFileSync('./'+code+'.sample',wire,{mode:0o600})
 }
 } finally {vi.useRealTimers()}
})
