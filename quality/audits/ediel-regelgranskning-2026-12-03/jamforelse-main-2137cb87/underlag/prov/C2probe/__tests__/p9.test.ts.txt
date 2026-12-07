import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
function move(raw:string,q:string){const re=new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'");const m=raw.match(re)![0];raw=raw.replace(m,'');return raw.replace("RFF+LI:CASE-1'","RFF+LI:CASE-1'"+m)}
describe('p',()=>{it('x',()=>{for(const r of ['E64','E32'])for(const q of ['Z14','Z15']){const b=structuralOwnerSource('Z06',r);const raw=move(b.raw_payload!,q);const d:any=resolveCanonicalRuntimeDecision({...b,raw_payload:raw});console.log('DEC '+r+' '+q+' '+JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code)}))}})})
