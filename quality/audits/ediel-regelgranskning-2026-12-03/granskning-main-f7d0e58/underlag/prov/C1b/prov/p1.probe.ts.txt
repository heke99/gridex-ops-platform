import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { decideProdatAperakOutcome } from '@/lib/ediel/prodat/prodatAperak'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { source, head } from '@/__tests__/fixtures/prodat-identity'
const UD:Parts=['NAD','UD',['199001011234','SE2','260'],'','Kund','Gatan 1','Staden','','12345','SE']
const IT:Parts=['NAD','IT',['735123456789012345','','9'],'','','Gatan 1','Staden','','12345','SE']
const BRP:Parts=['NAD','Z02',['22222','160','SVK'],'','','','','','','SE']
export function body(code:string,reason:string,opt:{li?:string,seq?:string,id?:string}={}):Parts[]{
  const seq=opt.seq??'1', id=opt.id??'735123456789012345', li=opt.li??'CASE-1'
  if(code==='Z05')return [line(seq,id,undefined,'9'),['DTM',['93','202701010000','203']],...characteristic('Z13',reason),['RFF',['Z05','NET']],['RFF',['LI',li]],UD,IT,BRP]
  if(code==='Z04')return [line(seq,id,undefined,'9'),['DTM',['92','202701010000','203']],['DTM',['354','15','806']],['QTY',['31','5000','KWH']],...characteristic('Z04','Z04'),...characteristic('Z13',reason),['CCI','','Z14'],['CAV',['','','','L639Q']],...characteristic('Z15','Z32'),['RFF',['MG','METER-1']],['RFF',['Z05','NET']],['RFF',['LI',li]],UD,IT,BRP]
  if(code==='Z02')return [line(seq,id,undefined,'9'),...characteristic('Z04','Z04'),...characteristic('Z13',reason),['RFF',['Z05','NET']],['RFF',['LI',li]],UD,IT]
  throw Error('code')
}
export function msg(code:string,b:Parts[]){
  const w=raw([...head(),...b],code).replace("+S+R+","+12345:ZZ+54321:ZZ+")
  return {...source(w,code),company_id:'00000000-0000-4000-8000-000000000010',status:'received' as const,message_version:'E2SE6A'}
}
export function show(label:string,m:any){
  let out:any
  try { const r=decideProdatAperakOutcome(m.raw_payload,{message:m}); out=r.outcome+' '+JSON.stringify(r.applicationErrors.map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference])) } catch(e){ out='THROW '+(e as Error).message.slice(0,140) }
  let pl='-'
  try { const d=resolveCanonicalRuntimeDecision(m); const ap=(d.responsePlan as any[]).find(p=>p.family==='APERAK'); const ct=(d.responsePlan as any[]).find(p=>p.family==='CONTRL')
   pl=`app=${d.applicationDecision} ctrl=${ct?ct.outcome:'-'} ap=${ap?ap.outcome:'-'} fn=${ap?.messageFunction??ap?.bgmFunction??''} errs=${JSON.stringify((ap?.applicationErrors??ap?.errors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference??e.referenceNumber]))}` } catch(e){ pl='THROW '+(e as Error).message.slice(0,140) }
  process.stdout.write(`#### ${label}: ${out} || ${pl}\n`)
}
const drop=(b:Parts[],pred:(p:Parts,i:number,b:Parts[])=>boolean)=>b.filter((p,i)=>!pred(p,i,b))
const isCci=(q:string)=>(p:Parts,i:number,b:Parts[])=>(p[0]==='CCI'&&p[2]===q)||(p[0]==='CAV'&&b[i-1]?.[0]==='CCI'&&b[i-1]?.[2]===q)
const isRff=(q:string)=>(p:Parts)=>p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]===q
const setCav=(b:Parts[],q:string,v:string)=>b.map((p,i)=>p[0]==='CAV'&&b[i-1]?.[0]==='CCI'&&b[i-1]?.[2]===q?['CAV',[v]] as Parts:p)
it('probe', () => {
  for (const [code,reasons] of [['Z05',['Z24','Z22','Z23']],['Z04',['Z24','Z22','Z23']],['Z02',['Z22','Z23']]] as const) for (const r of reasons) {
    const b=body(code,r)
    show(`${code}/${r} ok`, msg(code,b))
    show(`${code}/${r} -223`, msg(code,drop(b,isCci('Z13'))))
    show(`${code}/${r} 223=K`, msg(code,setCav(b,'Z13','K')))
    show(`${code}/${r} 223=C`, msg(code,setCav(b,'Z13','C')))
    show(`${code}/${r} 223=LK`, msg(code,setCav(b,'Z13','LK')))
    show(`${code}/${r} 223=Z21`, msg(code,setCav(b,'Z13','Z21')))
    show(`${code}/${r} 223=Z26`, msg(code,setCav(b,'Z13','Z26')))
    show(`${code}/${r} 223 two CAV`, msg(code,b.flatMap((p,i)=>p[0]==='CAV'&&b[i-1]?.[2]==='Z13'?[p,['CAV',[r]] as Parts]:[p])))
    show(`${code}/${r} 223 dubbel`, msg(code,b.flatMap((p,i)=>p[0]==='CAV'&&b[i-1]?.[2]==='Z13'?[p,['CCI','','Z13'] as Parts,['CAV',['Z22']] as Parts]:[p])))
    show(`${code}/${r} -LI`, msg(code,drop(b,isRff('LI'))))
    show(`${code}/${r} LI blank`, msg(code,b.map(p=>isRff('LI')(p)?['RFF',['LI','']] as Parts:p)))
    show(`${code}/${r} -260`, msg(code,drop(b,isRff('Z05'))))
    show(`${code}/${r} 260 blank`, msg(code,b.map(p=>isRff('Z05')(p)?['RFF',['Z05','']] as Parts:p)))
    show(`${code}/${r} 260 5 chars`, msg(code,b.map(p=>isRff('Z05')(p)?['RFF',['Z05','NETXY']] as Parts:p)))
    show(`${code}/${r} -UD`, msg(code,drop(b,p=>p[0]==='NAD'&&p[1]==='UD')))
    show(`${code}/${r} -IT`, msg(code,drop(b,p=>p[0]==='NAD'&&p[1]==='IT')))
    show(`${code}/${r} -Z02`, msg(code,drop(b,p=>p[0]==='NAD'&&p[1]==='Z02')))
    show(`${code}/${r} -211`, msg(code,drop(b,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='93')))
    show(`${code}/${r} -210`, msg(code,drop(b,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='92')))
    show(`${code}/${r} +210`, msg(code,[b[0],['DTM',['92','202612010000','203']],...b.slice(1)]))
    show(`${code}/${r} +211`, msg(code,[b[0],['DTM',['93','202612010000','203']],...b.slice(1)]))
    show(`${code}/${r} +310 Z41`, msg(code,[...b.slice(0,2),...characteristic('Z17','Z41'),...b.slice(2)]))
    show(`${code}/${r} +310 XYZ`, msg(code,[...b.slice(0,2),...characteristic('Z17','XYZ'),...b.slice(2)]))
    show(`${code}/${r} 209 agency 89`, msg(code,b.map(p=>p[0]==='LIN'?line('1','735123456789012345',undefined,'89'):p)))
    show(`${code}/${r} LIN seq 2`, msg(code,b.map(p=>p[0]==='LIN'?line('2','735123456789012345',undefined,'9'):p)))
    show(`${code}/${r} two LIN gap`, msg(code,[...b,...body(code,r,{seq:'3',id:'735123456789012352',li:'CASE-2'})]))
    show(`${code}/${r} two LIN dubbel`, msg(code,[...b,...body(code,r,{seq:'1',id:'735123456789012352',li:'CASE-2'})]))
    show(`${code}/${r} two LIN ok`, msg(code,[...b,...body(code,r,{seq:'2',id:'735123456789012352',li:'CASE-2'})]))
    show(`${code}/${r} LIN2 -223`, msg(code,[...b,...drop(body(code,r,{seq:'2',id:'735123456789012352',li:'CASE-2'}),isCci('Z13'))]))
    show(`${code}/${r} LIN2 -LI`, msg(code,[...b,...drop(body(code,r,{seq:'2',id:'735123456789012352',li:'CASE-2'}),isRff('LI'))]))
    show(`${code}/${r} LIN2 -260`, msg(code,[...b,...drop(body(code,r,{seq:'2',id:'735123456789012352',li:'CASE-2'}),isRff('Z05'))]))
    show(`${code}/${r} LIN2 -211`, msg(code,[...b,...drop(body(code,r,{seq:'2',id:'735123456789012352',li:'CASE-2'}),p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='93')]))
  }
})
