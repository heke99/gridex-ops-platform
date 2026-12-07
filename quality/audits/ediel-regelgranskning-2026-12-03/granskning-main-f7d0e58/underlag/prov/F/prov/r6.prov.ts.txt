// Egna prov (GR2 område F): samma mutationer som r1-r4 men med kanonisk policy (produktionsväg), datum 2026-11-18.
import {appendFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {resolveCanonicalMessagePolicy} from '@/lib/ediel/core/messagePolicy'
import {energyHandoffMessage,observationHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/F/prov/out_r6.txt'
const D='2026-11-18'
const sum=(r:any)=>({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 iss:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.kind[0]}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const company='11111111-1111-4111-8111-111111111111', sid='22222222-2222-4222-8222-222222222222'
const ctx=(m:any)=>{const raw=fix(m.raw_payload);return {...m,id:sid,company_id:company,raw_payload:raw,message_received_at:D+'T20:00:00Z',created_at:D+'T20:00:00Z',
 execution_context_snapshot:{receivedUtiltsContext:{version:1,contextOrigin:'database_insert',sourceMessageId:sid,companyId:company,environment:m.environment??'test',messageCode:m.message_code,
 sourceReceivedAt:D+'T20:00:00Z',capturedAt:D+'T20:00:00Z',payloadHash:createHash('sha256').update(raw).digest('hex')}}}}
const run=(name:string,m0:any)=>{let out;try{const m=ctx(m0);const p:any=resolveCanonicalMessagePolicy(m as any);if(!p)throw new Error('no policy');
 out={g:p.guide?.guideRevision,...sum(runUtiltsRuntimeForMessage(m as any,{canonicalPolicy:p}))}}catch(e:any){out='THROW '+e.message}
 appendFileSync(OUT,name+' => '+JSON.stringify(out)+'\n')}
const rep=(m:any,a:string,b:string)=>{if(!m.raw_payload.includes(a))throw new Error('missing '+a);return {...m,raw_payload:m.raw_payload.replace(a,b)}}
const rm=(m:any,seg:string)=>({...m,raw_payload:m.raw_payload.split('\n').filter((l:string)=>!l.startsWith(seg)).join('\n')})
const t=(n:string,f:()=>any)=>{try{run(n,f())}catch(x:any){appendFileSync(OUT,n+' => SETUP '+x.message+'\n')}}
const msg=(code:string,bpi:string,mks:string,body:string[])=>({environment:'test',direction:'inbound',message_family:'UTILTS',message_code:code,message_standard:'edifact',
 message_version:'E5SE5A',application_reference:bpi,parsed_payload:{},validation_report:null,metering_point_id:null,business_match_status:'matched',grid_owner_id:'33333333-3333-4333-8333-333333333333',
 raw_payload:["UNA:+.? '",`UNB+UNOC:3+91100:ZZ+21660:ZZ+261118:1811+R5${code}++${bpi}++1'`,"UNH+1+UTILTS:D:02B:UN:E5SE5A'",`BGM+${code}${code.startsWith('S')?':SVK:260':'::260'}+DOC${code}1+9+AB'`,
 "DTM+137:202611181811:203'","DTM+735:?+0100:406'",`MKS+23+${mks}::260'`,"NAD+MS+91100:SVK:260'","NAD+MR+21660:SVK:260'","NAD+DDQ'",...body,"UNT+1+1'","UNZ+1+R5"+code+"'"].join('\n')})
it('r6',()=>{
 writeFileSync(OUT,'')
 const o:any=observationHandoffMessage(D,company)
 t('E66 SCH ställningar 10000->11000 energi 500 (diff 1000)',()=>o)
 t('E66 SCH ställningar energi 1000 (stämmer)',()=>rep(o,"QTY+136:500","QTY+136:1000"))
 const e:any=energyHandoffMessage(D,company)
 t('E66 timvärde 60:806 utan avtal',()=>rep(rep(rep(e,"DTM+354:15:806","DTM+354:60:806"),"202607010000202607010015","202607010000202607010100"),"DTM+597:202607010020:203","DTM+597:202607010120:203"))
})
