import {appendFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {resolveCanonicalMessagePolicy} from '@/lib/ediel/core/messagePolicy'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
const OUT='<JMF>/F/probe/out3.txt'
const w=(n:string,v:unknown)=>appendFileSync(OUT,n+' => '+(typeof v==='string'?v:JSON.stringify(v))+'\n')
it('p3',()=>{
 const e=energyHandoffMessage('2026-10-05')
 const m={...e,raw_payload:e.raw_payload!.replace("735999260731000007","735999260731000008")}
 try{const p:any=resolveCanonicalMessagePolicy(m as any,undefined,{admissionAt:'2026-10-05'});w('policy',{g:p?.guide?.guideRevision,ref:p?.referenceDate,code:p?.code})}catch(x:any){w('policy throw',x.message)}
 const r=runUtiltsRuntimeForMessage(m as any,{referenceDate:'2026-10-05'})
 w('badgsrn all issues',r.validation.issues.map((i:any)=>`${i.severity}:${i.kind}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}`))
 // ERR inbound with missing STS+E01
 const err=e.raw_payload!.replace('BGM+E66::260','BGM+ERR::260').replace("STS+7++E88::260'","STS+7++E88::260'\nRFF+TN:X1'\nRFF+E66:DOC1'")
 const errNo=err.split('\n').filter(l=>!l.startsWith('SEQ')&&!l.startsWith('QTY')&&!l.startsWith('DTM+597:202607010000')&&!l.startsWith("STS+7++21")&&!l.startsWith('LIN')&&!l.startsWith('MEA')&&!l.startsWith('CCI')&&!l.startsWith('CAV')&&!l.startsWith('DTM+354')).join('\n')
 const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
 for(const [n,raw] of [['ERR no STS E01',errNo],['ERR no 4343',errNo.replace('+9+AB','+9')]] as const){
  try{const r2=runUtiltsRuntimeForMessage({...e,message_code:'ERR',application_reference:'23-DDQ-E66-T',raw_payload:fix(raw)} as any,{referenceDate:'2026-10-05'})
  w(n,{cls:r2.validation.classification,a:r2.ackPlan.aperakOutcome,iss:r2.validation.issues.map((i:any)=>i.code)})}catch(x:any){w(n+' throw',x.message)}
 }
 // 1000 IDE and mixed res, mixed reasons, two UNH
 const lines=e.raw_payload!.split('\n'); const s=lines.findIndex(l=>l.startsWith('IDE+')); const t=lines.findIndex(l=>l.startsWith('UNT+'))
 const tx=lines.slice(s,t)
 const many=[...lines.slice(0,s)]; for(let i=0;i<1000;i++) many.push(...tx.map(l=>l.replace('GRIDEX2607E66001','TX'+i)))
 many.push(...lines.slice(t))
 try{const r3=runUtiltsRuntimeForMessage({...e,raw_payload:fix(many.join('\n'))} as any,{referenceDate:'2026-10-05'})
 w('1000 IDE',{cls:r3.validation.classification,a:r3.ackPlan.aperakOutcome,shouldA:r3.ackPlan.shouldSendAperak,n:r3.transactionDispositions.length,iss:[...new Set(r3.validation.issues.map((i:any)=>i.code))],erc:[...new Set((r3.ackPlan.aperakApplicationErrors??[]).map((x:any)=>x.ercCode+'/'+x.fieldCode))]})}catch(x:any){w('1000 IDE throw',x.message)}
 const two=[...lines.slice(0,t),...tx.map(l=>l.replace('GRIDEX2607E66001','TX2').replace("DTM+354:15:806'","DTM+354:1:802'").replace('202607010000202607010015','202607010000202608010000')),...lines.slice(t)]
 try{const r4=runUtiltsRuntimeForMessage({...e,raw_payload:fix(two.join('\n'))} as any,{referenceDate:'2026-10-05'})
 w('mixed res',{cls:r4.validation.classification,a:r4.ackPlan.aperakOutcome,iss:r4.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.code}:${i.aperakErcCode}/${i.aperakFieldCode}/${i.utiltsErrCode??''}`)})}catch(x:any){w('mixed throw',x.message)}
 const mr=[...lines.slice(0,t),...tx.map(l=>l.replace('GRIDEX2607E66001','TX2').replace("STS+7++E88::260'","STS+7++E23::260'")),...lines.slice(t)]
 try{const r5=runUtiltsRuntimeForMessage({...e,raw_payload:fix(mr.join('\n'))} as any,{referenceDate:'2026-10-05'})
 w('mixed reasons',{cls:r5.validation.classification,a:r5.ackPlan.aperakOutcome,iss:r5.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.code}:${i.aperakErcCode}/${i.aperakFieldCode}`)})}catch(x:any){w('mr throw',x.message)}
})
