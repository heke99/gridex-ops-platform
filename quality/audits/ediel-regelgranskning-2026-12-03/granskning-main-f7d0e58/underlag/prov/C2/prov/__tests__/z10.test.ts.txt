import {describe,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const sum=(d:any)=>JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])})
const cnt=(r:string,d:number)=>r.replace(/UNT\+(\d+)/,(_:any,n:any)=>'UNT+'+(Number(n)+d))
describe('z10',()=>{it('x',()=>{
 const s:any=structuralOwnerSource('Z10');const raw:string=s.raw_payload;const o:string[]=['RAW '+raw]
 const R=(l:string,r:string)=>o.push(l+' '+sum(resolveCanonicalRuntimeDecision({...s,raw_payload:r})))
 R('base',raw)
 R('utan DTM+92',cnt(raw.replace(/DTM\+92:[^']*'/,''),-1))
 R('205 i morgon',raw.replace(/DTM\+137:\d{12}/,'DTM+137:202712311200'))
 R('utan 259',cnt(raw.replace(/CCI\+\+Z16'CAV\+[^']*'/,''),-2))
 R('216 kl 06',raw.replace(/DTM\+157:(\d{8})0000/,'DTM+157:$10600'))
 writeFileSync('granskning2/C2/prov/z10.out',o.join('\n'))
})})
