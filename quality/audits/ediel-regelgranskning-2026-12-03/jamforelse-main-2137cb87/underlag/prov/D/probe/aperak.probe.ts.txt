import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { decideProdatAperakOutcome } from '@/lib/ediel/prodat/prodatAperak'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { msg, object } from '@/__tests__/fixtures/prodat-prior-flow'
type P = readonly (string | readonly string[])[]
const drop=(b:P[],pred:(p:P,i:number,b:P[])=>boolean)=>b.filter((p,i)=>!pred(p,i,b))
const isCci=(q:string)=>(p:P,i:number,b:P[])=>(p[0]==='CCI'&&p[2]===q)||(p[0]==='CAV'&&b[i-1]?.[0]==='CCI'&&b[i-1]?.[2]===q)
const isRff=(q:string)=>(p:P)=>p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]===q
const setCav=(b:P[],q:string,v:string)=>b.map((p,i)=>p[0]==='CAV'&&b[i-1]?.[0]==='CCI'&&b[i-1]?.[2]===q?['CAV',[v]]:p)
function show(label:string,m:any){
  let out:any
  try { const r=decideProdatAperakOutcome(m.raw_payload,{message:m}); out=r.outcome+' '+JSON.stringify(r.applicationErrors.map((e:any)=>[e.ercCode,e.fieldCode,(e.text??'').slice(0,40),e.referenceQualifier,e.lineItemReference])) } catch(e){ out='THROW '+(e as Error).message }
  const d=resolveCanonicalRuntimeDecision(m)
  const ap=(d.responsePlan as any[]).find(p=>p.family==='APERAK')
  console.log(`#### ${label}: app=${d.applicationDecision} plan=${ap?ap.outcome:'-'} keys=${ap?Object.keys(ap).join(','):''} errs=${JSON.stringify((ap?.applicationErrors??ap?.errors??[]).map((e:any)=>[e.ercCode,e.fieldCode,(e.text??'').slice(0,45)]))} disp=${JSON.stringify((d as any).disposition??(d as any).prodatDisposition??null)?.slice(0,120)}`)
}
it('probe', () => {
  show('Z14V ok', msg('Z14','S17'))
  show('Z14V -325', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isRff('Z09'))))
  show('Z14V -260', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isRff('Z05'))))
  show('Z14V -LI', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isRff('LI'))))
  show('Z14V -322', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isCci('Z23'))))
  show('Z14V 322=A76', msg('Z14','S17','CASE-ALPHA', setCav(object('Z14','S17'),'Z23','A76')))
  show('Z14V 506 bad', msg('Z14','S17','CASE-ALPHA', object('Z14','S17').map(p=>p[0]==='CAV'&&Array.isArray(p[1])&&p[1][4]==='8716867000030'?['CAV',['','','','','8716867000099']]:p)))
  show('Z14V -513', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isCci('Z22'))))
  show('Z14V -217', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isCci('Z04'))))
  show('Z14V -IT', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), p=>p[0]==='NAD'&&p[1]==='IT')))
  show('Z14V -DTM354', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='354')))
  show('Z14V -DTM693', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='693')))
  show('Z14V 223=Z96 with positive fields', msg('Z14','S17','CASE-ALPHA', setCav(object('Z14','S17'),'Z13','Z96')))
  show('Z14V 223=Z24', msg('Z14','S17','CASE-ALPHA', setCav(object('Z14','S17'),'Z13','Z24')))
  show('Z14V -223', msg('Z14','S17','CASE-ALPHA', drop(object('Z14','S17'), isCci('Z13'))))
  show('Z14N -322', msg('Z14','Z96','CASE-ALPHA', drop(object('Z14','Z96'), isCci('Z23'))))
  show('Z14N 322=A74', msg('Z14','Z96','CASE-ALPHA', setCav(object('Z14','Z96'),'Z23','A74')))
  show('Z14N -LI', msg('Z14','Z96','CASE-ALPHA', drop(object('Z14','Z96'), isRff('LI'))))
  show('Z15V -324', msg('Z15','S17','CASE-ALPHA', drop(object('Z15','S17'), isCci('Z25'))))
  show('Z15V 324=X99', msg('Z15','S17','CASE-ALPHA', setCav(object('Z15','S17'),'Z25','X99')))
  show('Z15V 322=A13', msg('Z15','S17','CASE-ALPHA', setCav(object('Z15','S17'),'Z23','A13')))
  show('Z15V -322', msg('Z15','S17','CASE-ALPHA', drop(object('Z15','S17'), isCci('Z23'))))
  show('Z15V -260', msg('Z15','S17','CASE-ALPHA', drop(object('Z15','S17'), isRff('Z05'))))
  show('Z15V -NAD UD', msg('Z15','S17','CASE-ALPHA', drop(object('Z15','S17'), p=>p[0]==='NAD'&&p[1]==='UD')))
  show('Z15V UD country missing', msg('Z15','S17','CASE-ALPHA', object('Z15','S17').map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['001','','89'],'','Synthetic']:p)))
  show('Z15V 324=E37', msg('Z15','S17','CASE-ALPHA', setCav(object('Z15','S17'),'Z25','E37')))
  show('Z15V 223=S18 not VH? (Z15VH)', msg('Z15','S18'))
  show('Z15V 223=Z96', msg('Z15','S17','CASE-ALPHA', setCav(object('Z15','S17'),'Z13','Z96')))
})
