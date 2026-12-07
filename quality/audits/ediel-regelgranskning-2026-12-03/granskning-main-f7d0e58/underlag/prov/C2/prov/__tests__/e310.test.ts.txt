import {describe,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const sum=(d:any)=>JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])})
const add=(raw:string,after:string,segs:string)=>raw.replace(after+"'",after+"'"+segs+"'").replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+segs.split("'").length))
describe('e',()=>{it('x',()=>{
 const o:string[]=[]
 for(const [r,lab] of [['E64','Z06F'],['E32','Z06G'],['E34','Z06E']] as const){const s:any=structuralOwnerSource('Z06',r);const raw=s.raw_payload
  for(const v of ['Z41','Z42']){o.push(lab+' 310='+v+' '+sum(resolveCanonicalRuntimeDecision({...s,raw_payload:add(raw,'CAV+'+r,"CCI++Z17'CAV+"+v)})))}
  o.push(lab+' utan310 '+sum(resolveCanonicalRuntimeDecision(s)))}
 // Z06E reversed name order and Z06E without UD
 const e:any=structuralOwnerSource('Z06','E34');
 o.push('Z06E utanUD '+sum(resolveCanonicalRuntimeDecision({...e,raw_payload:e.raw_payload.replace(/NAD\+UD\+[^']*'/,'').replace(/UNT\+(\d+)/,(_:any,n:any)=>'UNT+'+(Number(n)-1))})))
 o.push('Z06E UD fel 3055 '+sum(resolveCanonicalRuntimeDecision({...e,raw_payload:e.raw_payload.replace(/NAD\+UD\+CUSTOMER-1::89/,'NAD+UD+CUSTOMER-1::ZZ')})))
 o.push('Z06E 260 fem tecken '+sum(resolveCanonicalRuntimeDecision({...e,raw_payload:e.raw_payload.replace('RFF+Z05:NET-1','RFF+Z05:ABCDE')})))
 o.push('Z06E 260 NET-1 base area: '+(e.raw_payload.match(/RFF\+Z05:[^']*/)||[''])[0])
 writeFileSync('granskning2/C2/prov/e310.out',o.join('\n'))
})})
