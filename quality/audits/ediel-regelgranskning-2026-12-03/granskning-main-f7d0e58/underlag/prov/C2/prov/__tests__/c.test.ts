import {describe,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const sum=(d:any)=>JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,sub:d.policy?.subtype,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])})
describe('c',()=>{it('x',()=>{
 const s:any=structuralOwnerSource('Z04');const raw=s.raw_payload.replace("CAV+Z22'","CAV+Z24'")
 const o=['Z04C base '+sum(resolveCanonicalRuntimeDecision({...s,raw_payload:raw})),'Z04C utan210 '+sum(resolveCanonicalRuntimeDecision({...s,raw_payload:raw.replace(/DTM\+92:[^']*'/,'').replace(/UNT\+(\d+)/,(_:any,n:any)=>'UNT+'+(Number(n)-1))}))]
 writeFileSync('granskning2/C2/prov/c.out',o.join('\n'))
})})
