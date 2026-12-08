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
it('probe2', () => {
  const c=body('Z05','Z24'); const l=body('Z05','Z22'); const z4=body('Z04','Z22'); const z4c=body('Z04','Z24')
  show('Z04L ok', msg('Z04',z4)); show('Z04C ok', msg('Z04',z4c)); show('Z04LK ok', msg('Z04',body('Z04','Z23')))
  show('Z05C 223 two CAV Z24+Z22', msg('Z05',swap(c,isCav(c,'Z13'),[['CAV',['Z24']],['CAV',['Z22']]])))
  show('Z05L 223 two CAV Z22+Z23', msg('Z05',swap(l,isCav(l,'Z13'),[['CAV',['Z22']],['CAV',['Z23']]])))
  show('Z05C LI space', msg('Z05',c.map(p=>p[0]==='RFF'&&(p[1] as string[])[0]==='LI'?['RFF',['LI',' ']] as Parts:p)))
  show('Z05L 260 space', msg('Z05',l.map(p=>p[0]==='RFF'&&(p[1] as string[])[0]==='Z05'?['RFF',['Z05',' ']] as Parts:p)))
  show('Z05C 260 ABCDE', msg('Z05',c.map(p=>p[0]==='RFF'&&(p[1] as string[])[0]==='Z05'?['RFF',['Z05','ABCDE']] as Parts:p)))
  show('Z05L 209 agency ZZ9', msg('Z05',l.map(p=>p[0]==='LIN'?line('1','735123456789012345',undefined,'ZZ9'):p)))
  show('Z05L 209 agency 89 IT 9', msg('Z05',l.map(p=>p[0]==='LIN'?line('1','735123456789012345',undefined,'89'):p)))
  show('Z05L LIN empty seq', msg('Z05',l.map(p=>p[0]==='LIN'?['LIN','','',['735123456789012345','','','9']] as Parts:p)))
  show('Z05L LIN seq 2', msg('Z05',l.map(p=>p[0]==='LIN'?line('2','735123456789012345',undefined,'9'):p)))
  show('Z05L two LIN gap', msg('Z05',[...l,...body('Z05','Z22',{seq:'3',id:'735123456789012352',li:'CASE-2'})]))
  show('Z05L header 211 only', msg('Z05',l.filter(p=>!(p[0]==='DTM')),{hdr:[['DTM',['93','202612060000','203']]]}))
  show('Z05C 311 missing', msg('Z05',c,{app:null}))
  show('Z05C 311 DGI', msg('Z05',c,{app:'23-DGI-PRODAT'}))
  show('Z05C 311 27-DDQ', msg('Z05',c,{app:'27-DDQ-PRODAT'}))
  show('Z05C 310 ZZ9', msg('Z05',[...c.slice(0,2),...characteristic('Z17','ZZ9'),...c.slice(2)]))
  show('Z05C BGM NA', msg('Z05',c,{bgm:"BGM+Z05+D+9+NA'"}))
  show('Z05C BGM no 313', msg('Z05',c,{bgm:"BGM+Z05+D+9'"}))
  show('Z05C BGM 313=XX', msg('Z05',c,{bgm:"BGM+Z05+D+9+XX'"}))
  show('Z05C BGM 1225=5', msg('Z05',c,{bgm:"BGM+Z05+D+5+AB'"}))
  show('Z05C no 204', msg('Z05',c,{bgm:"BGM+Z05+D++AB'"}))
  show('Z05C BGM no 203', msg('Z05',c,{bgm:"BGM+Z05++9+AB'"}))
  show('Z05C 258 on LIN', msg('Z05',c.map(p=>p[0]==='LIN'?line('1','735123456789012345','2','9'):p)))
  show('Z05L LIN2 C829 211 missing', msg('Z05',[l[0].length?line('1','735123456789012345','1','9'):l[0],...l.slice(1).filter(p=>!(p[0]==='DTM')),line('2','735999999999999999','2','9'),...l.slice(1).map(p=>p[0]==='RFF'&&(p[1] as string[])[0]==='LI'?['RFF',['LI','CASE-2']] as Parts:p)]))
  // Z04L field forms
  show('Z04L 217 dubbel konflikt', msg('Z04',swap(z4,(p,i)=>isCav(z4,'Z04')(p,i),[['CAV',['Z04']],['CCI','','Z04'],['CAV',['Z01']]])))
  show('Z04L 242 dubbel', msg('Z04',swap(z4,(p,i)=>isCav(z4,'Z14')(p,i),[['CAV',['','','','L639Q']],['CCI','','Z14'],['CAV',['','','','L917']]])))
  show('Z04L 254 dubbel', msg('Z04',swap(z4,(p,i)=>isCav(z4,'Z15')(p,i),[['CAV',['Z32']],['CCI','','Z15'],['CAV',['Z31']]])))
  show('Z04L 508 :806', msg('Z04',z4.map(p=>p[0]==='DTM'&&(p[1] as string[])[0]==='354'?['DTM',['354','','806']] as Parts:p)))
  show('Z04L 508 no fmt', msg('Z04',z4.map(p=>p[0]==='DTM'&&(p[1] as string[])[0]==='354'?['DTM',['354','15']] as Parts:p)))
  show('Z04L 210 empty', msg('Z04',z4.map(p=>p[0]==='DTM'&&(p[1] as string[])[0]==='92'?['DTM',['92','','203']] as Parts:p)))
  show('Z04L 212 empty', msg('Z04',[...z4.slice(0,2),['DTM',['51','','203']],...z4.slice(2)]))
  show('Z04L 212 dubbel', msg('Z04',[...z4.slice(0,2),['DTM',['51','202612060000','203']],['DTM',['51','202612070000','203']],...z4.slice(2)]))
  show('Z04L 212 dubbel lika', msg('Z04',[...z4.slice(0,2),['DTM',['51','202612060000','203']],['DTM',['51','202612060000','203']],...z4.slice(2)]))
  show('Z04L 210 header only', msg('Z04',z4.filter(p=>!(p[0]==='DTM'&&(p[1] as string[])[0]==='92')),{hdr:[['DTM',['92','202612060000','203']]]}))
  show('Z04L 223=L', msg('Z04',swap(z4,isCav(z4,'Z13'),[['CAV',['L']]])))
  show('Z04L 223 dubbel', msg('Z04',swap(z4,isCav(z4,'Z13'),[['CAV',['Z22']],['CCI','','Z13'],['CAV',['Z22']]])))
  show('Z04L 217=Z02', msg('Z04',swap(z4,isCav(z4,'Z04'),[['CAV',['Z02']]])))
  show('Z04L 217=Z03', msg('Z04',swap(z4,isCav(z4,'Z04'),[['CAV',['Z03']]])))
  show('Z04L 242 L641Q', msg('Z04',swap(z4,isCav(z4,'Z14'),[['CAV',['','','','L641Q']]])))
  show('Z04L 242 XXXX', msg('Z04',swap(z4,isCav(z4,'Z14'),[['CAV',['','','','L999Q']]])))
  show('Z04L 242 missing', msg('Z04',z4.filter((p,i)=>!(p[0]==='CCI'&&p[2]==='Z14')&&!isCav(z4,'Z14')(p,i))))
  show('Z04L 242 only 506', msg('Z04',swap(z4,isCav(z4,'Z14'),[['CAV',['','','','','8716867000030']]])))
  show('Z04L +320', msg('Z04',[...z4.slice(0,-3),['RFF',['Z08','X']],...z4.slice(-3)]))
  show('Z04L +240', msg('Z04',[...z4.slice(0,-3),['RFF',['Z06','X']],...z4.slice(-3)]))
  show('Z04L +211', msg('Z04',[z4[0],['DTM',['93','202701010000','203']],...z4.slice(1)]))
  show('Z04L +302 diff', msg('Z04',[z4[0],['DTM',['90','202701020000','203']],...z4.slice(1)]))
  show('Z04L +302 10-digit', msg('Z04',[z4[0],['DTM',['90','2701020000','203']],...z4.slice(1)]))
  show('Z04L 233 != 209', msg('Z04',z4.map(p=>p[0]==='NAD'&&p[1]==='IT'?['NAD','IT',['735123456789012352','','9'],'','','Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z04L IV no name', msg('Z04',[...z4,['NAD','IV',['','',''],'','','Gatan 1','Staden','','12345','SE']]))
  show('Z04L +214 only', msg('Z04',[...z4.slice(0,2),...characteristic('Z02','X'),...z4.slice(2)]))
  show('Z04L -213', msg('Z04',z4.filter(p=>p[0]!=='QTY')))
  show('Z04L -224', msg('Z04',z4.filter(p=>!(p[0]==='RFF'&&(p[1] as string[])[0]==='MG'))))
  show('Z04L -306', msg('Z04',z4.filter((p,i)=>!(p[0]==='CCI'&&p[2]==='Z07')&&!isCav(z4,'Z07')(p,i))))
  show('Z04L +261', msg('Z04',[...z4.slice(0,-3),['RFF',['ANJ','X']],...z4.slice(-3)]))
  show('Z04C +261', msg('Z04',[...z4c.slice(0,-3),['RFF',['ANJ','X']],...z4c.slice(-3)]))
  show('Z04C +211', msg('Z04',[z4c[0],['DTM',['93','202701010000','203']],...z4c.slice(1)]))
  show('Z04C BGM 5', msg('Z04',z4c,{bgm:"BGM+Z04+D+5+AB'"}))
  show('Z04C 217=Z03', msg('Z04',swap(z4c,isCav(z4c,'Z04'),[['CAV',['Z03']]])))
  show('Z04C -IT', msg('Z04',z4c.filter(p=>!(p[0]==='NAD'&&p[1]==='IT'))))
  show('Z04C 223=Z25', msg('Z04',swap(z4c,isCav(z4c,'Z13'),[['CAV',['Z25']]])))
  show('Z04C LIN gap', msg('Z04',[...z4c,...body('Z04','Z24',{seq:'3',id:'735123456789012352',li:'CASE-2'})]))
  show('Z04C mixed: LIN2 -LI', msg('Z04',[...z4c,...body('Z04','Z24',{seq:'2',id:'735123456789012352',li:'CASE-2'}).filter(p=>!(p[0]==='RFF'&&(p[1] as string[])[0]==='LI'))]))
  // Z02
  const z2=body('Z02','Z22')
  show('Z02L ok', msg('Z02',z2)); show('Z02L NA', msg('Z02',z2,{bgm:"BGM+Z02+D+9+NA'"})); show('Z02L no313', msg('Z02',z2,{bgm:"BGM+Z02+D+9'"})); show('Z02L 313=XX', msg('Z02',z2,{bgm:"BGM+Z02+D+9+XX'"}))
  show('Z02L -217', msg('Z02',z2.filter((p,i)=>!(p[0]==='CCI'&&p[2]==='Z04')&&!isCav(z2,'Z04')(p,i))))
  show('Z02L 217=Z02', msg('Z02',swap(z2,isCav(z2,'Z04'),[['CAV',['Z02']]])))
  show('Z02L 223=Z24', msg('Z02',swap(z2,isCav(z2,'Z13'),[['CAV',['Z24']]])))
  show('Z02L -IT', msg('Z02',z2.filter(p=>!(p[0]==='NAD'&&p[1]==='IT'))))
  show('Z02L 233!=209', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='IT'?['NAD','IT',['735123456789012352','','9'],'','','Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z02L +261', msg('Z02',[...z2.slice(0,-2),['RFF',['ANJ','X']],...z2.slice(-2)]))
  show('Z02L +210', msg('Z02',[z2[0],['DTM',['92','202701010000','203']],...z2.slice(1)]))
  show('Z02L +157', msg('Z02',[z2[0],['DTM',['157','202701010000','203']],...z2.slice(1)]))
  show('Z02L UD name order reversed', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['199001011234','SE2','260'],'',['Anna','Andersson'],'Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z02L UD -228', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['199001011234','SE2','260'],'','','Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z02L UD -231', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['199001011234','SE2','260'],'','Kund','Gatan 1','Staden','','','SE'] as Parts:p)))
  show('Z02L UD -229', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['199001011234','SE2','260'],'','Kund','','Staden','','12345','SE'] as Parts:p)))
  show('Z02L UD 227 bad qual', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['199001011234','SE9','260'],'','Kund','Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z02L UD SE2 alpha', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['ABCDEFGHIJKL','SE2','260'],'','Kund','Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z02L UD SE1 alpha', msg('Z02',z2.map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['ABCDEFGHIJ','SE1','260'],'','Kund','Gatan 1','Staden','','12345','SE'] as Parts:p)))
  show('Z02L LIN with C829', msg('Z02',z2.map(p=>p[0]==='LIN'?line('1','735123456789012345','1','9'):p)))
  show('Z02L +222 X', msg('Z02',[...z2.slice(0,1),['CCI','','Z12'],['CAV',['','','','D']],...z2.slice(1)]))
})
