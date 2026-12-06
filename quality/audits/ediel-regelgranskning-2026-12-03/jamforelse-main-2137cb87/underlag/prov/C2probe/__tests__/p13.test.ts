import {describe,it,vi} from 'vitest'
import {readFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const DIR='<JMF>/C2probe/'
describe('p',()=>{it('z04d',()=>{
 const probes=JSON.parse(readFileSync(DIR+'z04d.json','utf8')) as any[]; const res:any[]=[]
 for(const p of probes){ const b=structuralOwnerSource('Z04'); let raw=b.raw_payload!.replace("CAV+:::L639Q:8716867000030","CAV+:::L641Q")
  for(const op of p.ops){ const re=new RegExp("CCI\\+\\+"+op[0]+"'CAV\\+[^']*'"); let rep:string
   if(op[1]===null) rep=''; else if(op[1]==='PARTS') rep=(op[2] as string[]).join("'")+"'"; else rep=`CCI++${op[0]}'CAV+${op[1]}'`
   const before=(raw.match(re)?.[0]??'').split("'").filter(Boolean).length; raw=raw.replace(re,rep); const after=rep.split("'").filter(Boolean).length
   raw=raw.replace(/UNT\+(\d+)\+/,(_,n)=>`UNT+${Number(n)-before+after}+`) }
  const d:any=resolveCanonicalRuntimeDecision({...b,raw_payload:raw})
  const neg=d.responsePlan.some((x:any)=>x.outcome==='negative'); res.push({id:p.id,exp:p.exp,accepted:!neg&&d.applicationDecision==='accepted',s:d.syntaxDecision,plan:d.responsePlan.map((x:any)=>[x.family,x.outcome,(x.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])}) }
 writeFileSync(DIR+'z04d_out.json',JSON.stringify(res))
},600000)})
