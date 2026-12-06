import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { msg, object } from '@/__tests__/fixtures/prodat-prior-flow'
type P = readonly (string | readonly string[])[]
function show(label:string,m:any){ const d=resolveCanonicalRuntimeDecision(m); const ap=(d.responsePlan as any[]).find(p=>p.family==='APERAK')
  console.log(`#### ${label}: app=${d.applicationDecision} aperak=${ap?ap.outcome:'-'} errs=${JSON.stringify((ap?.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode))} issues=${JSON.stringify(d.issues.map((i:any)=>i.code).slice(0,4))}`) }
const map=(b:P[],f:(p:P,i:number)=>P|P[]|null)=>b.flatMap((p,i)=>{const r=f(p,i); return r===null?[]:Array.isArray(r[0])?r as P[]:[r as P]})
it('more', () => {
  const v=object('Z14','S17') as P[]
  show('a Z14V IT agency 89 vs LIN 9', msg('Z14','S17','CASE-ALPHA', map(v,p=>p[0]==='NAD'&&p[1]==='IT'?['NAD','IT',['735123456789012345','','89'],'','','Street','City','','12345','SE']:p) as any))
  show('b Z14V IT id differs', msg('Z14','S17','CASE-ALPHA', map(v,p=>p[0]==='NAD'&&p[1]==='IT'?['NAD','IT',['735123456789012352','','9'],'','','Street','City','','12345','SE']:p) as any))
  show('c Z14V 260 two chars', msg('Z14','S17','CASE-ALPHA', map(v,p=>p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='Z05'?['RFF',['Z05','NE']]:p) as any))
  show('k Z14V 222 bad', msg('Z14','S17','CASE-ALPHA', map(v,(p,i)=>p[0]==='CAV'&&v[i-1]?.[0]==='CCI'&&v[i-1]?.[2]==='Z12'?['CAV',['','','','X']]:p) as any))
  const n=object('Z14','Z96') as P[]
  show('e Z14N LIN with 209', msg('Z14','Z96','CASE-ALPHA', map(n,p=>p[0]==='LIN'?['LIN','1','',['735123456789012345','','','9']]:p) as any))
  const z=object('Z15','S17') as P[]
  show('g1 Z15V -327', msg('Z15','S17','CASE-ALPHA', map(z,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?null:p) as any))
  show('g2 Z15V 327 bad', msg('Z15','S17','CASE-ALPHA', map(z,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?['DTM',['164','2026100100','203']]:p) as any))
  show('h Z15V -326', msg('Z15','S17','CASE-ALPHA', map(z,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='693'?null:p) as any))
  show('i Z15V +C829', msg('Z15','S17','CASE-ALPHA', map(z,p=>p[0]==='LIN'?[...p,['1','1']]:p) as any))
  const base=msg('Z14','S17'); show('l Z14V 4343=NA', {...base, raw_payload: base.raw_payload!.replace("+9+AB'","+9+NA'")})
  console.log('#### l changed', base.raw_payload!.includes("+9+AB'"))
  show('m Z14V 323 B77 invalid', msg('Z14','S17','CASE-ALPHA', map(v,(p,i)=>p[0]==='CAV'&&v[i-1]?.[0]==='CCI'&&v[i-1]?.[2]==='Z24'?['CAV',['B77']]:p) as any))
  show('n Z14VH without DTM+91', msg('Z14','S18','CASE-ALPHA', map(object('Z14','S18') as P[],p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='91'?null:p) as any))
})
