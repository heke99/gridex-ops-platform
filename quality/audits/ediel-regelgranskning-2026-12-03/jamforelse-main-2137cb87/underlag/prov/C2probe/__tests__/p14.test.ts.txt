import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
function sum(d:any){return JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])}).slice(0,400)}
const cases:[string,string,string][]=[['SAME-METERS',"RFF+MG:NEW'","RFF+MG:METER-1'"],['NO-OLD-METER',"RFF+Z02:METER-1'",""],['WRONG-TIME',"DTM+157:202610150000:203","DTM+157:202610150600:203"],['ZERO-508',"DTM+354:15:806","DTM+354:0:806"],['508-203',"DTM+354:15:806","DTM+354:15:203"],['NO-216',"DTM+157:202610150000:203'",""],['NO-223',"CCI++Z13'CAV+E58'",""],['WRONG-REASON',"CAV+E58","CAV+E64"],['217-COMP',"CCI++Z04'CAV+Z04'","CCI++Z04'CAV+:::Z04'"],['NO-508',"DTM+354:15:806'",""]]
describe('p',()=>{it('x',()=>{const z=structuralOwnerSource('Z10');for(const [n,a,b] of cases){let raw=z.raw_payload!; if(!raw.includes(a)){console.log('DEC '+n+' NOMATCH');continue}; raw=raw.replace(a,b); const diff=(a.split("'").filter(Boolean).length)-(b.split("'").filter(Boolean).length); raw=raw.replace(/UNT\+(\d+)\+/,(_,x)=>`UNT+${Number(x)-diff}+`); console.log('DEC '+n+' '+sum(resolveCanonicalRuntimeDecision({...z,raw_payload:raw})))}})})
