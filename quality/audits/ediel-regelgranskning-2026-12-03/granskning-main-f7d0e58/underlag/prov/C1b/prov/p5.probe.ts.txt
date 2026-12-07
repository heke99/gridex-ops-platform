import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { decideProdatAperakOutcome } from '@/lib/ediel/prodat/prodatAperak'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { resolveProdatAckMessageFunction } from '@/lib/ediel/prodat/prodatAckMessageFunction'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { source, head } from '@/__tests__/fixtures/prodat-identity'
const UD:Parts=['NAD','UD',['199001011234','SE2','260'],'','Kund','Gatan 1','Staden','','12345','SE']
const IT:Parts=['NAD','IT',['735123456789012345','','9'],'','','Gatan 1','Staden','','12345','SE']
const BRP:Parts=['NAD','Z02',['22222','160','SVK'],'','','','','','','SE']
function body(code:string,reason:string,opt:{li?:string,seq?:string,id?:string}={}):Parts[]{
  const seq=opt.seq??'1', id=opt.id??'735123456789012345', li=opt.li??'CASE-1'
  if(code==='Z05')return [line(seq,id,undefined,'9'),['DTM',['93','202701010000','203']],...characteristic('Z13',reason),['RFF',['Z05','NET']],['RFF',['LI',li]],UD,IT,BRP]
  if(code==='Z04')return [line(seq,id,undefined,'9'),['DTM',['92','202701010000','203']],['DTM',['354','15','806']],['QTY',['31','5000','KWH']],...characteristic('Z04','Z04'),...characteristic('Z07','Z11'),['CCI','','Z12'],['CAV',['','','','D']],...characteristic('Z13',reason),['CCI','','Z14'],['CAV',['','','','L639Q']],...characteristic('Z15','Z32'),['RFF',['MG','METER-1']],['RFF',['Z05','NET']],['RFF',['LI',li]],UD,IT,BRP]
  if(code==='Z02')return [line(seq,id,undefined,'9'),...characteristic('Z04','Z04'),...characteristic('Z13',reason),['RFF',['Z05','NET']],['RFF',['LI',li]],UD,IT]
  throw Error('code')
}
function msg(code:string,b:Parts[],opt:{bgm?:string,hdr?:Parts[],app?:string|null}={}){
  let w=raw([...head(),...(opt.hdr??[]),...b],code).replace("+S+R+","+12345:ZZ+54321:ZZ+")
  if(opt.bgm!==undefined)w=w.replace(`BGM+${code}+D+9+AB'`,opt.bgm)
  if(opt.app!==undefined)w=w.replace('+23-DDQ-PRODAT',opt.app===null?'':'+'+opt.app)
  return {...source(w,code),company_id:'00000000-0000-4000-8000-000000000010',status:'received' as const,message_version:'E2SE6A'}
}
function show(label:string,m:any){
  let out:any, fn='-'
  try { const r=decideProdatAperakOutcome(m.raw_payload,{message:m}); out=r.outcome+' '+JSON.stringify(r.applicationErrors.map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference])) } catch(e){ out='THROW '+(e as Error).message.slice(0,140) }
  let pl='-'
  try { const d=resolveCanonicalRuntimeDecision(m); const ap=(d.responsePlan as any[]).find(p=>p.family==='APERAK'); const ct=(d.responsePlan as any[]).find(p=>p.family==='CONTRL')
   const errs=(ap?.applicationErrors??ap?.errors??[])
   try{ fn=ap?resolveProdatAckMessageFunction({sourceWire:tokenizeEdifact(m.raw_payload),hasProdatWire:true,messageCode:m.message_code,outcome:ap.outcome,applicationErrors:errs}):'-'}catch(e){fn='THROW '+(e as Error).message.slice(0,60)}
   pl=`app=${d.applicationDecision} ctrl=${ct?ct.outcome:'-'} ap=${ap?ap.outcome:'-'} fn=${fn} errs=${JSON.stringify(errs.map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference??e.referenceNumber]))}` } catch(e){ pl='THROW '+(e as Error).message.slice(0,140) }
  process.stdout.write(`#### ${label}: ${out} || ${pl}\n`)
}
const swap=(b:Parts[],from:(p:Parts,i:number)=>boolean,to:Parts[])=>b.flatMap((p,i)=>from(p,i)?to:[p])
const isCav=(b:Parts[],q:string)=>(p:Parts,i:number)=>p[0]==='CAV'&&b[i-1]?.[0]==='CCI'&&b[i-1]?.[2]===q
it("probe5", () => {
  const z4=body("Z04","Z22"); const z2=body("Z02","Z22"); const l=body("Z05","Z22"); const c=body("Z05","Z24")
  show("Z04L 217 misplaced", msg("Z04",swap(z4,isCav(z4,"Z04"),[["CAV",["","Z04"]]])))
  show("Z02 -209", msg("Z02",z2.map(p=>p[0]==="LIN"?["LIN","1","",["","","","9"]] as Parts:p)))
  show("Z05L -209", msg("Z05",l.map(p=>p[0]==="LIN"?["LIN","1","",["","","","9"]] as Parts:p)))
  show("Z05L +310 Z41", msg("Z05",[...l.slice(0,2),...characteristic("Z17","Z41"),...l.slice(2)]))
  show("Z05C 223 misplaced", msg("Z05",swap(c,isCav(c,"Z13"),[["CAV",["","Z24"]]])))
  show("Z05L +210", msg("Z05",[l[0],["DTM",["92","202612010000","203"]],...l.slice(1)]))
})
