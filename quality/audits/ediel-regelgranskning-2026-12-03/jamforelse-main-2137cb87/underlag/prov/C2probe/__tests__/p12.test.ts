import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
function sum(d:any){return JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>[i.code,i.prodatDiagnostic?.fieldNumber])}).slice(0,500)}
describe('p',()=>{it('x',()=>{
 const z=structuralOwnerSource('Z04'); console.log('DEC Z04L base '+sum(resolveCanonicalRuntimeDecision(z)))
 for(const [q,v] of [['Z04','Z99'],['Z15','Z99'],['Z14',':::L999Q'],['Z14',':::l639q'],['Z04','Z02']] as const){const raw=z.raw_payload!.replace(new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'"),`CCI++${q}'CAV+${v}'`);console.log('DEC Z04L '+q+'='+v+' '+sum(resolveCanonicalRuntimeDecision({...z,raw_payload:raw})))}
})})
