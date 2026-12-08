import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
function sum(d:any){return JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>[i.code,i.prodatDiagnostic?.fieldNumber])}).slice(0,600)}
describe('p',()=>{it('x',()=>{
 const z10=structuralOwnerSource('Z10'); console.log('RAW Z10 '+z10.raw_payload); console.log('DEC Z10 base '+sum(resolveCanonicalRuntimeDecision(z10)))
 for(const [q,v] of [['Z04','Z99'],['Z15','Z99'],['Z14',':::L999Q']] as const){const raw=z10.raw_payload!.replace(new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'"),`CCI++${q}'CAV+${v}'`);console.log('DEC Z10 '+q+'='+v+' '+(raw===z10.raw_payload?'NOCHANGE ':'')+sum(resolveCanonicalRuntimeDecision({...z10,raw_payload:raw})))}
 const e=structuralOwnerSource('Z06','E34'); console.log('RAW Z06E '+e.raw_payload); console.log('DEC Z06E base '+sum(resolveCanonicalRuntimeDecision(e)))
 for(const [q,v] of [['Z04','Z99'],['Z15','Z99']] as const){const raw=e.raw_payload!.replace(new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'"),`CCI++${q}'CAV+${v}'`);console.log('DEC Z06E '+q+'='+v+' '+sum(resolveCanonicalRuntimeDecision({...e,raw_payload:raw})))}
 const f=structuralOwnerSource('Z06','E64'); const raw=f.raw_payload!.replace("CCI++Z04'CAV+Z04'","CCI++Z04'CAV+Z99'").replace("CAV+:::L639Q:8716867000030","CAV+:::L917:8716867000030").replace("CCI++Z15'CAV+Z32'","CCI++Z15'CAV+Z31'"); console.log('DEC Z06F 217=Z99 L917 Z31 '+sum(resolveCanonicalRuntimeDecision({...f,raw_payload:raw})))
})})
