import {describe,it,vi} from 'vitest'
import {appendFileSync,writeFileSync} from 'node:fs'
const OUT='granskning2/C2/prov/b0.out';writeFileSync(OUT,'');const log=(...a:any[])=>appendFileSync(OUT,a.join(' ')+'\n')
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import {build,wrap,send} from './base'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
describe('b',()=>{it('base',()=>{
 for(const k of ['Z09B','Z09D:start','Z09D:slut','Z09F','Z09G','Z08H']){
  let b;try{b=build(k)}catch(e:any){log('BUILDFAIL',k,e.message);continue}
  const raw=wrap(b.segments)
  log('RAW',k,raw)
  const v=send(b,raw,b.kind.startsWith('Z09D'))
  log('SEND',k,v.ok,JSON.stringify(v.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>[i.code,i.description])))
  const src={...structuralOwnerSource('Z09'),raw_payload:raw,message_code:k.slice(0,3)}
  const d:any=resolveCanonicalRuntimeDecision(src as any)
  log('RECV',k,d.syntaxDecision,d.applicationDecision,JSON.stringify(d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])),JSON.stringify(d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code)).slice(0,300))
 }
})})
