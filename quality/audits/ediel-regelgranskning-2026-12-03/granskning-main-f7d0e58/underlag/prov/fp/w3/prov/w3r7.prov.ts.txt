// Egna prov (GR2 område F): samma mutationer som r1-r4 men med kanonisk policy (produktionsväg), datum 2026-11-18.
import {appendFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {resolveCanonicalMessagePolicy} from '@/lib/ediel/core/messagePolicy'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/fp/w3/prov/out_r7.txt'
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
it('r7',()=>{
 writeFileSync(OUT,'')
 const PIA="PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'"
 const base=["IDE+24+S05TX1'","LOC+239+TES:SVK:260'","NAD+DDK+11111:SVK:260'","NAD+DDQ+21660:SVK:260'","LIN+++8716867000030:::9'",PIA,
  "DTM+324:202610010000202611010000:719'","DTM+368:202611181800:203'","DTM+354:1:802'","STS+7++E43::260'","MEA+AAZ++KWH'","CCI+++E02::260'","CAV+E01::260'","SEQ++1'"]
 t('S05 kvantitet',()=>msg('S05','23-DDQ-S05-S','E03',[...base,"QTY+136:5'"]))
 t('S05 endast pris (PRI+CUX, ingen QTY)',()=>msg('S05','23-DDQ-S05-S','E03',[...base,"PRI+CAL:1.5'","CUX+2:SEK'"]))
 t('S05 endast belopp (MOA, ingen MEA/QTY)',()=>msg('S05','23-DDQ-S05-S','E03',[...base.filter(l=>!l.startsWith('MEA')).map(l=>l.replace('8716867000030','7331507000020')),"MOA+9:100:SEK'"]))
 t('S05 två valutor',()=>msg('S05','23-DDQ-S05-S','E03',[...base,"MOA+9:100:SEK'","MOA+9:10:EUR'","QTY+136:5'"]))
 t('S05 532 före periodens slut',()=>msg('S05','23-DDQ-S05-S','E03',[...base.map(l=>l.replace('DTM+368:202611181800','DTM+368:202610151800')),"QTY+136:5'"]))
 t('S05 utan roll-NAD',()=>({...msg('S05','23-DDQ-S05-S','E03',[...base,"QTY+136:5'"]),raw_payload:msg('S05','23-DDQ-S05-S','E03',[...base,"QTY+136:5'"]).raw_payload.replace("NAD+DDQ'\n","")}))
 t('S05 STS7 E88',()=>msg('S05','23-DDQ-S05-S','E03',[...base.map(l=>l.replace('STS+7++E43::260','STS+7++E88::260')),"QTY+136:5'"]))
 t('S05 LOC175 medskickad (533)',()=>msg('S05','23-DDQ-S05-S','E03',[...base.map(l=>l.startsWith('LOC+239')?"LOC+175+735999260731000007::9'\n"+l:l),"QTY+136:5'"]))
 const e:any=energyHandoffMessage(D,company)
 t('E66 utan QTY',()=>rep(e,"QTY+136:500'\n",""))
 t('E66 597 i framtiden',()=>rep(e,"DTM+597:202607010020:203","DTM+597:202712010020:203"))
 t('E66 QTY med C186 enhet',()=>rep(e,"QTY+136:500'","QTY+136:500:KWH'"))
 const s:any=s02PlanningFixture({company,transactions:[{reference:'A',point:'735999260731000007',quantity:5}]})
 const s2={...s,raw_payload:s.raw_payload.replace(/202610011811/g,'202611181811').replace('DTM+368:202610011810','DTM+368:202611181810').replace('202610010000202611010000','202612010000202701010000')}
 t('S02 med AGR',()=>rep(s2,"MEA+AAZ++KWH'","MEA+AAZ++KWH'\nAGR+1'"))
 t('S02 QTY+136',()=>rep(s2,"QTY+135:5","QTY+136:5"))
})
