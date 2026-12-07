// w3 eget prov: C2N-REG2-242. Samma ram som granskning2/C2/prov z06.test.ts.
import {describe,it,vi} from 'vitest'
import {readFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const GR2='granskning2'
describe('reg2',()=>{it('run',()=>{
 const rows=JSON.parse(readFileSync(GR2+'/C2/prov/z06_out.json','utf8'))
 const base=rows.find((r:any)=>r.id==='V16-Z06F-DELAD-242-SENARE-SKA-IGNORERAS')
 const src:any=structuralOwnerSource('Z06','E64')
 const out:any[]=[]
 const run=(name:string,raw:string)=>{const d:any=resolveCanonicalRuntimeDecision({...src,raw_payload:raw,message_code:'Z06'})
  out.push({name,a:d.applicationDecision,plan:d.responsePlan.map((x:any)=>[x.family,x.outcome,(x.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code)})}
 run('reg2 242=L917 (gruppens prov)',base.raw)
 run('reg2 242=L641Q (samma som reg1)',base.raw.replace("CAV+:::L917","CAV+:::L641Q"))
 const noReg2=base.raw.replace(/CCI\+\+Z14'CAV\+:::L917'/,'').replace(/UNT\+(\d+)/,(_m:string,n:string)=>'UNT+'+(Number(n)-2))
 run('reg2 utan 242 (kontroll)',noReg2)
 writeFileSync(GR2+'/fp/w3/c2prov/reg2_out.json',JSON.stringify(out,null,1))
})})
